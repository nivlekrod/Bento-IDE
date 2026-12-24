import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './fitness-helpers';

const HOOKS = 'packages/desktop-shell/src/main/features/command-mirror/infrastructure/ShellHistoryHooks.ts';
const POWERSHELL = 'packages/desktop-shell/src/main/features/command-mirror/infrastructure/powerShellHistoryHook.ts';
const SPOOL = 'packages/desktop-shell/src/main/features/command-mirror/infrastructure/ShellCommandSpool.ts';
const LAUNCH = 'packages/desktop-shell/src/main/features/task-tabs/infrastructure/regularShellHistory.ts';
const POLICY = 'packages/core-domain/src/features/task-tabs/domain/RestorePolicy.ts';
const USE_CASE = 'packages/core-domain/src/features/task-tabs/application/RestoreAfterRebootUseCase.ts';

const read = (rel: string): string => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

describe('FF-71: comandos do terminal comum da aba (R71)', () => {
  it('o hook só acrescenta ao arquivo da aba, com umask 077, sem rede nem eval', () => {
    const hooks = read(HOOKS);
    const writes = [...hooks.matchAll(/>>\s*("?\$BENTO_SHELL_HISTORY[^ )]*)/g)].map((match) => match[1]);
    expect(writes).toEqual(['$BENTO_SHELL_HISTORY.$fish_pid', '"$BENTO_SHELL_HISTORY.$$"']);
    expect([...hooks.matchAll(/umask 077/g)]).toHaveLength(2);
    expect(hooks).not.toMatch(/\bcurl\b|\beval\b|\bbind\b|commandline -r|READLINE_LINE/);
  });

  it('o hook do PowerShell também: só acrescenta ao arquivo da aba, sem rede, sem rodar texto e sem tocar no perfil', () => {
    const hook = read(POWERSHELL);
    expect([...hook.matchAll(/\[IO\.File\]::(\w+)\(([^,]+),/g)].map((match) => [match[1], match[2]])).toEqual([['AppendAllText', '$global:__bento.File']]);
    expect(hook).toContain('File = "$env:BENTO_SHELL_HISTORY.$PID"');
    expect(hook).not.toMatch(/Invoke-|\biex\b|\$PROFILE|Set-Content|Add-Content|Out-File|Set-PSReadLine|Net\.Web/i);
  });

  it('nunca edita os arquivos da pessoa: só grava na pasta dos hooks', () => {
    const hooks = read(HOOKS);
    const all = [...hooks.matchAll(/fs\.writeFileSync\(/g)].length;
    const inside = [...hooks.matchAll(/fs\.writeFileSync\((path\.join\(paths\.directory, name\)),/g)].length;
    expect(all).toBeGreaterThan(0);
    expect(inside).toBe(all);
    expect(hooks).not.toMatch(/\.bashrc'|config\.fish|appendFile/);
  });

  it('só o terminal comum recebe o hook; Claude e terminais de comando nunca', () => {
    const launch = read(LAUNCH);
    expect(launch).toMatch(/const NOT_REGULAR = \/_\(claude\|cmd\\d\+\)\$\//);
    expect(launch).toMatch(/request\.command !== undefined \|\| request\.keepOutputOnExit === true \|\| NOT_REGULAR\.test\(request\.sessionName\)/);
  });

  it('comando digitado nunca religa sozinho; sem reinício segue rodando, com reinício vira desligado', () => {
    expect(read(SPOOL)).not.toMatch(/autoRestart/);
    expect(read(POLICY)).toMatch(/rebooted \|\| record\.origin !== 'terminal'/);
    expect(read(USE_CASE)).toMatch(/commandsToSettle\(await this\.gateways\.commands\.list\(tab\.id\), rebooted\)/);
  });
});
