import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './fitness-helpers';
import { productionSources } from './fitness-sources';

const SHELL = 'packages/desktop-shell/src';

function read(rel: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, SHELL, rel), 'utf-8');
}

/** Corpo de um método (do nome até a primeira chave fechada na margem do método). */
function methodBody(source: string, name: string): string {
  const start = source.indexOf(`public ${name}(`);
  return start < 0 ? '' : source.slice(start, source.indexOf('\n  }\n', start));
}

describe('FF-76: aviso de versão nova e reiniciar sem perder nada (R75)', () => {
  it('reiniciar encerra sem matar o tmux, instala, reabre pelo AppImage e sai, nessa ordem', () => {
    const restart = methodBody(read('main/features/app-release/infrastructure/ElectronAppRestartAdapter.ts'), 'restart');
    const order = ['shutdown()', 'installPending()', 'relaunch(', 'exit(0)'].map((step) => restart.indexOf(step));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(read('main/features/app-release/infrastructure/ElectronAppRestartAdapter.ts')).toContain("env['APPIMAGE']");
    const shutdown = methodBody(read('main/bootstrap/MainContainer.ts'), 'shutdown');
    expect(shutdown).not.toMatch(/kill-server|killServer|killSession|killAll(?!Now)/);
  });

  it('o modo que só abre o instalador tem o mesmo nome no app, no instalador e no ensaio do CI', () => {
    const option = /ONLY_OPEN = '--([\w-]+)'/.exec(read('main/platform/windowsInstaller.ts'))?.[1] ?? 'falta';
    const script = fs.readFileSync(path.join(REPO_ROOT, 'packages/desktop-shell/build/installer.nsh'), 'utf-8');
    // `preInit` roda antes de tudo o que o instalador faz.
    expect(script.slice(script.indexOf('!macro preInit'), script.indexOf('!macroend'))).toContain(`"${option}"`);
    expect(fs.readFileSync(path.join(REPO_ROOT, 'scripts/release/verify-installer.mjs'), 'utf-8')).toContain(`'--${option}'`);
  });

  it('só o "Reiniciar agora" reabre o app (guardando o lugar antes); nada de quitAndInstall', () => {
    const sources = productionSources().filter((file) => file.rel.startsWith(SHELL));
    const relaunchers = sources.filter((file) => /\bapp\.relaunch\(/.test(file.content)).map((file) => file.rel);
    expect(relaunchers).toEqual([`${SHELL}/main/bootstrap/buildAppUpdate.ts`]);
    expect(sources.filter((file) => /quitAndInstall\(/.test(file.content)).map((file) => file.rel)).toEqual([]);
    // Ligado (o padrão), o electron-updater instala sozinho ao sair, até a versão que o antivírus barrou.
    expect(read('main/bootstrap/buildAppRelease.ts')).toContain('autoUpdater.autoInstallOnAppQuit = false;');
  });

  it('a tela manda só o id da aba; workspace e projeto vêm do registro', () => {
    const ipc = read('main/features/app-release/ipc/AppUpdateIpcController.ts');
    expect(ipc).toMatch(/z\.object\(\{ tabId: [^}]+\}\)\.strict\(\)/);
    expect(read('preload/appUpdateBridge.ts')).toContain('{ tabId }');
  });

  it('o aviso de versão nova é só o ↺ do Claude: nada de chip na barra da janela', () => {
    const sources = productionSources().filter((file) => file.rel.startsWith(`${SHELL}/renderer`));
    expect(sources.filter((file) => /AppUpdateNotice|AppUpdateChip|app-update-chip|Depois</.test(file.content)).map((file) => file.rel)).toEqual([]);
    expect(read('renderer/features/task-tabs/components/ClaudePanelActions.tsx')).toContain('useAppUpdate(activeTabId)');
    const button = read('renderer/features/task-tabs/components/ClaudeRestartButton.tsx');
    expect(button).toContain('onClick={restartNow}');
    // Versão nova vence o aviso do Claude desatualizado (que volta depois do reinício).
    expect(button.indexOf('if (pending)')).toBeGreaterThan(0);
    expect(button.indexOf('if (pending)')).toBeLessThan(button.indexOf('claudeReopenReason(claudeCli);'));
  });

  it('Claude de outra versão: ferramenta desconhecida pede para reiniciar e o Claude vivo ganha marca de abertura', () => {
    expect(read('main/features/ide-mcp/application/McpProtocol.ts')).toContain('reinicie o Bento para usar');
    expect(read('main/features/task-tabs/infrastructure/ClaudeTerminalLauncher.ts')).toContain('trackClaudeLaunch(this.deps.launches');
  });
});
