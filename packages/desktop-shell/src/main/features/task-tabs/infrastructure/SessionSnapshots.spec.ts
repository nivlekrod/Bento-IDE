import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectMode, openTestSessions, type TestSessions } from '@bento/test-support';
import { type EnsureTerminalSessionRequest, RestoreAfterRebootUseCase, type SessionCommand, type TaskTab, type TaskTabRepository } from '@bento/core-domain';
import { photoText, SessionSnapshots } from './SessionSnapshots';
import { buildNewSessionArgs } from './TmuxCliSessionAdapter';

const opened: TestSessions[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((sessions) => sessions.stop()));
});

const TAB_SESSION = 'bento_snap_1_ab12';
const WAIT = { timeout: 20_000, interval: 100 };

/** Sessões de verdade desta máquina (tmux ou serviço do Windows), num endereço só do teste. */
async function setup() {
  const sessions = await openTestSessions();
  opened.push(sessions);
  const { dir, terminals: adapter } = sessions;
  const tab = { id: 'tab-1', tmuxSessionName: TAB_SESSION, workspaceDirectory: dir, index: 1, portOffset: 0 };
  const snapshots = new SessionSnapshots({
    root: path.join(dir, 'session-snapshots'),
    screens: sessions.screens,
    tabs: async () => [tab],
    secrets: async () => ({ SENHA_QA: 'hunter2-qa' }),
    scrub: (text, secrets) => Object.entries(secrets).reduce((out, [key, value]) => out.split(value).join(`<segredo:${key}>`), text)
  });
  const open = (sessionName: string, command: SessionCommand, extra: Partial<EnsureTerminalSessionRequest> = {}): Promise<void> =>
    adapter.ensureSession({ workingDirectory: dir, tabIndex: 1, portOffset: 0, sessionName, command, ...extra });
  const alive = async (name: string): Promise<boolean | undefined> => (await sessions.tabStates.readAll()).find((state) => state.session === name)?.alive;
  /** A tela com o texto, depois de parar de mudar (runner lento: a saída chega aos poucos). */
  const settled = async (name: string, text: string): Promise<void> => {
    let last = '';
    await vi.waitFor(async () => {
      const before = last;
      last = await sessions.screen(name);
      expect(last).toContain(text);
      expect(last).toBe(before);
    }, { timeout: 20_000, interval: 300 });
  };
  return { dir, tab, adapter, snapshots, sessions, open, alive, settled };
}

const says = (text: string, stays: boolean): SessionCommand => ({
  kind: 'program',
  run: { program: process.execPath, args: ['-e', `console.log(${JSON.stringify(text)});${stays ? 'setInterval(() => {}, 1000)' : ''}`] }
});

describe('SessionSnapshots (sessões reais, endereço isolado)', { timeout: 60_000 }, () => {
  it('foto sem o vazio do fim; grande guarda só o fim, começando numa linha inteira', () => {
    expect(photoText('a\nb\n\n   \n\x1b[0m\n')).toBe('a\nb\x1b[0m\n');
    expect(photoText('\n  \n')).toBe('');
    expect(photoText('saida\n\n\nPane is dead (status 0, Thu Dec 24 00:28:12 2026)\n')).toBe('saida\x1b[0m\n');
    expect(photoText('linha-1\nlinha-2\nlinha-3', 12)).toBe('linha-3\x1b[0m\n');
  });

  it('grava a tela (sem o Claude, segredo trocado, 0600/0700), desliga tudo e a tela volta; sessão viva nunca é tocada', async () => {
    const { dir, tab, adapter, snapshots, sessions, open, alive, settled } = await setup();
    const log = path.join(dir, 'espelho.log');
    fs.writeFileSync(log, 'saida-cmd-6070\n');
    fs.writeFileSync(`${log}.done`, '');
    await open(TAB_SESSION, says('tela-antes-6070 hunter2-qa', true));
    await open(`${TAB_SESSION}_cmd1`, { kind: 'follow', file: log }, { keepOutputOnExit: true });
    await open(`${TAB_SESSION}_claude`, says('claude-6070', true));
    await vi.waitFor(async () => expect(await alive(`${TAB_SESSION}_cmd1`)).toBe(false), WAIT);
    await settled(TAB_SESSION, 'tela-antes-6070');
    await settled(`${TAB_SESSION}_cmd1`, 'saida-cmd-6070');

    expect(await snapshots.capture()).toBe(2);
    const photoDir = path.join(dir, 'session-snapshots', 'tab-1');
    expect(fs.readdirSync(photoDir).sort()).toEqual([`${TAB_SESSION}.txt`, `${TAB_SESSION}_cmd1.txt`]);
    expectMode(photoDir, 0o700);
    const photo = fs.readFileSync(path.join(photoDir, `${TAB_SESSION}.txt`), 'utf8');
    expectMode(path.join(photoDir, `${TAB_SESSION}.txt`), 0o600);
    expect(photo).toContain('tela-antes-6070 <segredo:SENHA_QA>');
    expect(photo).not.toContain('hunter2-qa');
    expect(await snapshots.capture()).toBe(0);
    expect(snapshots.captureSync()).toBe(0);

    await sessions.powerOff();
    expect(await adapter.listSessions()).toEqual([]);
    const settle = vi.fn(async () => undefined);
    const repo = { findAll: async () => [tab as unknown as TaskTab] } as unknown as TaskTabRepository;
    const restore = new RestoreAfterRebootUseCase(repo, { terminal: adapter, snapshots, commands: { list: async () => [], settle }, rerunner: { rerun: async () => false } });
    expect(await restore.execute({ enabled: true })).toMatchObject({ rebooted: true, screens: 2 });
    await vi.waitFor(async () => expect(await alive(`${TAB_SESSION}_cmd1`)).toBe(false), WAIT);
    await settled(TAB_SESSION, 'tela-antes-6070 <segredo:SENHA_QA>');
    await settled(`${TAB_SESSION}_cmd1`, 'saida-cmd-6070');
    expect(await alive(TAB_SESSION)).toBe(true);
    expect([...(await adapter.listSessions())].sort()).toEqual([TAB_SESSION, `${TAB_SESSION}_cmd1`]);

    const again = await restore.execute({ enabled: true });
    expect(again).toMatchObject({ rebooted: false, screens: 0 });
  });

  it('terminal fechado perde a foto; fechar a aba e a limpeza da abertura apagam a pasta', async () => {
    const { adapter, snapshots, open, settled } = await setup();
    await open(TAB_SESSION, says('base-6071', true));
    await open(`${TAB_SESSION}_cmd2`, says('cmd-6071', true), { keepOutputOnExit: true });
    await settled(TAB_SESSION, 'base-6071');
    await settled(`${TAB_SESSION}_cmd2`, 'cmd-6071');
    expect(await snapshots.capture()).toBe(2);
    await adapter.killSession(`${TAB_SESSION}_cmd2`);
    expect(snapshots.captureSync()).toBe(1);
    expect((await snapshots.list('tab-1')).map((photo) => photo.sessionName)).toEqual([TAB_SESSION]);
    expect(await snapshots.pruneExcept(new Set(['tab-1']))).toBe(0);
    await snapshots.remove('tab-1');
    expect(await snapshots.list('tab-1')).toEqual([]);
    expect(await snapshots.list('../fora')).toEqual([]);
  });

  it('foto na criação: o arquivo vai entre aspas (caminho com aspas e espaço) e o shell abre depois', () => {
    const args = buildNewSessionArgs('/s.sock', { sessionName: 'bento_x', workingDirectory: '/w', tabIndex: 1, portOffset: 0, replayFile: "/fotos/d'ela x.txt" });
    expect(args.slice(-3)).toEqual(['sh', '-c', `cat '/fotos/d'\\''ela x.txt' 2>/dev/null; exec "\${SHELL:-/bin/sh}" -l`]);
    const command = buildNewSessionArgs('/s.sock', { sessionName: 'bento_x_cmd1', workingDirectory: '/w', tabIndex: 1, portOffset: 0, replayFile: '/f.txt', keepOutputOnExit: true });
    expect(command.slice(8, 11)).toEqual(['sh', '-c', "cat '/f.txt' 2>/dev/null; sleep 0.5"]);
  });
});
