import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectMode, windowsPending } from '@bento/test-support';
import { RestoreAfterRebootUseCase, type TaskTab, type TaskTabRepository } from '@bento/core-domain';
import { photoText, SessionSnapshots } from './SessionSnapshots';
import { buildNewSessionArgs, TmuxCliSessionAdapter } from './TmuxCliSessionAdapter';

const dirs: string[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    try {
      execFileSync('/usr/bin/tmux', ['-S', path.join(dir, 'bento.sock'), 'kill-server'], { stdio: 'ignore' });
    } catch {
      // Servidor já morto (o teste mata de propósito).
    }
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

const TAB_SESSION = 'bento_snap_1_ab12';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-snap-'));
  dirs.push(dir);
  const socket = path.join(dir, 'bento.sock');
  const tab = { id: 'tab-1', tmuxSessionName: TAB_SESSION, workspaceDirectory: dir, index: 1, portOffset: 0 };
  const adapter = new TmuxCliSessionAdapter(socket, '/usr/bin/tmux', async () => ({}));
  const snapshots = new SessionSnapshots({
    root: path.join(dir, 'session-snapshots'),
    socketPath: socket,
    tabs: async () => [tab],
    secrets: async () => ({ SENHA_QA: 'hunter2-qa' }),
    scrub: (text, secrets) => Object.entries(secrets).reduce((out, [key, value]) => out.split(value).join(`<segredo:${key}>`), text)
  });
  const tmux = (...args: string[]): string => execFileSync('/usr/bin/tmux', ['-S', socket, ...args], { encoding: 'utf8' });
  return { dir, socket, tab, adapter, snapshots, tmux };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Espera as telas pararem de mudar (runner lento: a saída ou o painel morto chega depois). */
async function settled(tmux: (...args: string[]) => string, sessions: ReadonlyArray<string>): Promise<void> {
  const screens = () => sessions.map((name) => tmux('capture-pane', '-p', '-e', '-t', name)).join('\0');
  let last = '';
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await wait(200);
    const now = screens();
    if (now === last) {
      return;
    }
    last = now;
  }
}

// tmux real no runner do CI passa dos 5 s padrão.
describe('SessionSnapshots (tmux real, socket isolado)', { timeout: 30_000 }, () => {
  it('foto sem o vazio do fim; grande guarda só o fim, começando numa linha inteira', () => {
    expect(photoText('a\nb\n\n   \n\x1b[0m\n')).toBe('a\nb\x1b[0m\n');
    expect(photoText('\n  \n')).toBe('');
    expect(photoText('saida\n\n\nPane is dead (status 0, Thu Dec 24 00:28:12 2026)\n')).toBe('saida\x1b[0m\n');
    expect(photoText('linha-1\nlinha-2\nlinha-3', 12)).toBe('linha-3\x1b[0m\n');
  });

  windowsPending('M4', 'foto da tela pelo serviço de terminal').it('grava a tela (sem o Claude, segredo trocado, 0600/0700), mata o tmux e a tela volta; sessão viva nunca é tocada', async () => {
    const { dir, socket, tab, adapter, snapshots, tmux } = setup();
    const base = { workingDirectory: dir, tabIndex: 1, portOffset: 0 };
    await adapter.ensureSession({ ...base, sessionName: TAB_SESSION, command: { kind: 'posix', script: "printf 'tela-antes-6070 hunter2-qa\\n'; exec sleep 600" } });
    await adapter.ensureSession({ ...base, sessionName: `${TAB_SESSION}_cmd1`, command: { kind: 'posix', script: 'echo saida-cmd-6070' }, keepOutputOnExit: true });
    await adapter.ensureSession({ ...base, sessionName: `${TAB_SESSION}_claude`, command: { kind: 'posix', script: 'echo claude-6070; exec sleep 600' } });
    // O comando termina um pouco depois de escrever; a tela só para de mudar com o painel já morto.
    const dead = () => tmux('list-panes', '-t', `${TAB_SESSION}_cmd1`, '-F', '#{pane_dead}').trim();
    await vi.waitFor(() => expect(dead()).toBe('1'), { timeout: 10_000, interval: 100 });
    await settled(tmux, [TAB_SESSION, `${TAB_SESSION}_cmd1`]);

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

    tmux('kill-server');
    expect(await adapter.listSessions()).toEqual([]);
    const settle = vi.fn(async () => undefined);
    const repo = { findAll: async () => [tab as unknown as TaskTab] } as unknown as TaskTabRepository;
    const restore = new RestoreAfterRebootUseCase(repo, { terminal: adapter, snapshots, commands: { list: async () => [], settle }, rerunner: { rerun: async () => false } });
    expect(await restore.execute({ enabled: true })).toMatchObject({ rebooted: true, screens: 2 });
    await vi.waitFor(() => expect(dead()).toBe('1'), { timeout: 10_000, interval: 100 });
    await settled(tmux, [TAB_SESSION, `${TAB_SESSION}_cmd1`]);

    expect(tmux('capture-pane', '-p', '-S', '-', '-t', TAB_SESSION)).toContain('tela-antes-6070 <segredo:SENHA_QA>');
    expect(tmux('list-panes', '-t', TAB_SESSION, '-F', '#{pane_dead}').trim()).toBe('0');
    expect(tmux('capture-pane', '-p', '-S', '-', '-t', `${TAB_SESSION}_cmd1`)).toContain('saida-cmd-6070');
    expect(tmux('list-panes', '-t', `${TAB_SESSION}_cmd1`, '-F', '#{pane_dead}').trim()).toBe('1');
    expect((await adapter.listSessions()).sort()).toEqual([TAB_SESSION, `${TAB_SESSION}_cmd1`]);

    const again = await restore.execute({ enabled: true });
    expect(again).toMatchObject({ rebooted: false, screens: 0 });
    expect(socket).toBeTruthy();
  });

  windowsPending('M4', 'foto da tela pelo serviço de terminal').it('terminal fechado perde a foto; fechar a aba e a limpeza da abertura apagam a pasta', async () => {
    const { dir, adapter, snapshots } = setup();
    const base = { workingDirectory: dir, tabIndex: 1, portOffset: 0 };
    await adapter.ensureSession({ ...base, sessionName: TAB_SESSION, command: { kind: 'posix', script: "echo base-6071; exec sleep 600" } });
    await adapter.ensureSession({ ...base, sessionName: `${TAB_SESSION}_cmd2`, command: { kind: 'posix', script: 'echo cmd-6071' }, keepOutputOnExit: true });
    await wait(400);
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
