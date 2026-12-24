import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { linuxOnly } from '@bento/test-support';
import { TmuxCliSessionAdapter } from './TmuxCliSessionAdapter';

const cleanupItems: Array<{ adapter: TmuxCliSessionAdapter; sessionName: string; dir: string }> =
  [];

afterEach(async () => {
  for (const item of cleanupItems.splice(0)) {
    await item.adapter.killSession(item.sessionName);
    await fs.rm(item.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

linuxOnly('tmux').describe('TmuxCliSessionAdapter (Integração Real tmux)', () => {
  it('cria sessão detached idempotente em socket isolado e encerra de forma limpa', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-tmux-test-'));
    const socketPath = path.join(dir, 'bento.sock');
    const adapter = new TmuxCliSessionAdapter(socketPath);
    const sessionName = `bento_test_${crypto.randomUUID().slice(0, 8)}`;
    cleanupItems.push({ adapter, sessionName, dir });

    expect(await adapter.hasSession(sessionName)).toBe(false);

    await adapter.ensureSession({
      sessionName,
      workingDirectory: os.tmpdir(),
      tabIndex: 2,
      portOffset: 20
    });
    expect(await adapter.hasSession(sessionName)).toBe(true);

    // Chamada repetida deve ser idempotente
    await adapter.ensureSession({
      sessionName,
      workingDirectory: os.tmpdir(),
      tabIndex: 2,
      portOffset: 20
    });
    expect(await adapter.hasSession(sessionName)).toBe(true);

    await adapter.killSession(sessionName);
    expect(await adapter.hasSession(sessionName)).toBe(false);
  });

  it('fechar a sessão mata a árvore inteira, inclusive processo que ignora SIGHUP', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-tmux-test-'));
    const adapter = new TmuxCliSessionAdapter(path.join(dir, 'bento.sock'));
    const sessionName = `bento_test_${crypto.randomUUID().slice(0, 8)}`;
    cleanupItems.push({ adapter, sessionName, dir });
    await adapter.ensureSession({
      sessionName,
      workingDirectory: os.tmpdir(),
      tabIndex: 3,
      portOffset: 30,
      command: { kind: 'posix', script: 'nohup sleep 6061 >/dev/null 2>&1 & sleep 6061' }
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await adapter.listSessions()).toEqual([sessionName]);
    const sleeps = sleepPids();
    expect(sleeps).toHaveLength(2);

    await adapter.killSession(sessionName);
    expect(await adapter.listSessions()).toEqual([]);
    expect(sleepPids()).toEqual([]);
  });

  it('encerra 110 sessões em lote (mais de um bloco de 100, sem "command too long"), com a árvore, e deixa as outras', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-tmux-test-'));
    const adapter = new TmuxCliSessionAdapter(path.join(dir, 'bento.sock'));
    const keep = `bento_keep_${crypto.randomUUID().slice(0, 6)}`;
    cleanupItems.push({ adapter, sessionName: keep, dir });
    const base = { workingDirectory: os.tmpdir(), tabIndex: 1, portOffset: 0 };
    await adapter.ensureSession({ ...base, sessionName: keep });
    await adapter.ensureSession({ ...base, sessionName: 'bento_lote_0', command: { kind: 'posix', script: 'nohup sleep 6061 >/dev/null 2>&1 & sleep 6061' } });
    const names = ['bento_lote_0', ...Array.from({ length: 109 }, (_, i) => `bento_lote_${i + 1}`)];
    // De 10 em 10: 100+ criações de uma vez travam o runner do CI (e os testes ao lado).
    for (let start = 1; start < names.length; start += 10) {
      await Promise.all(names.slice(start, start + 10).map((sessionName) => adapter.ensureSession({ ...base, sessionName })));
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sleepPids()).toHaveLength(2);

    const started = Date.now();
    await adapter.killSessions([...names, 'bento_lote_nao_existe']);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(await adapter.listSessions()).toEqual([keep]);
    expect(sleepPids()).toEqual([]);
  }, 60_000);

  it('sessão nasce com o ambiente do projeto (virtualenv), e o da chamada vence', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-tmux-test-'));
    const project = async (): Promise<Record<string, string>> => ({ VIRTUAL_ENV: '/proj/.venv', PATH: '/proj/.venv/bin:/usr/bin', FOO: 'projeto' });
    const adapter = new TmuxCliSessionAdapter(path.join(dir, 'bento.sock'), '/usr/bin/tmux', project);
    const sessionName = `bento_test_${crypto.randomUUID().slice(0, 8)}`;
    cleanupItems.push({ adapter, sessionName, dir });
    await adapter.ensureSession({ sessionName, workingDirectory: dir, tabIndex: 4, portOffset: 40, environment: { FOO: 'chamada' } });
    const shown = execFileSync('/usr/bin/tmux', ['-S', path.join(dir, 'bento.sock'), 'show-environment', '-t', sessionName], { encoding: 'utf-8' });
    expect(shown).toContain('VIRTUAL_ENV=/proj/.venv\n');
    expect(shown).toContain('PATH=/proj/.venv/bin:/usr/bin\n');
    expect(shown).toContain('FOO=chamada\n');
  });

  it('cada sessão recebe o índice e o offset da própria aba, não os da primeira que abriu o tmux', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-tmux-test-'));
    const socket = path.join(dir, 'bento.sock');
    const adapter = new TmuxCliSessionAdapter(socket);
    const tabs = [1, 2].map((index) => ({ index, sessionName: `bento_test_${crypto.randomUUID().slice(0, 8)}`, seen: path.join(dir, `aba-${index}`) }));
    cleanupItems.push(...tabs.map(({ sessionName }) => ({ adapter, sessionName, dir })));

    for (const { index, sessionName, seen } of tabs) {
      const script = `echo "$BENTO_TAB_INDEX $BENTO_PORT_OFFSET" > '${seen}'; sleep 30`;
      await adapter.ensureSession({ sessionName, workingDirectory: dir, tabIndex: index, portOffset: index * 20, command: { kind: 'posix', script } });
    }
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(await Promise.all(tabs.map(({ seen }) => fs.readFile(seen, 'utf-8')))).toEqual(['1 20\n', '2 40\n']);
  });

  it('comando que termina deixa a saída na tela, sem processo vivo, até a sessão fechar', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-tmux-test-'));
    const socket = path.join(dir, 'bento.sock');
    const adapter = new TmuxCliSessionAdapter(socket);
    const sessionName = `bento_test_${crypto.randomUUID().slice(0, 8)}_cmd1`;
    cleanupItems.push({ adapter, sessionName, dir });
    await adapter.ensureSession({ sessionName, workingDirectory: dir, tabIndex: 5, portOffset: 50, command: { kind: 'posix', script: 'echo saida-6062; exit 3' }, keepOutputOnExit: true });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const tmux = (args: string[]): string => execFileSync('/usr/bin/tmux', ['-S', socket, ...args, '-t', sessionName], { encoding: 'utf-8' });

    expect(await adapter.listSessions()).toEqual([sessionName]);
    expect(tmux(['list-panes', '-F', '#{pane_dead}']).trim()).toBe('1');
    expect(tmux(['capture-pane', '-p', '-S', '-'])).toContain('saida-6062');
    await adapter.killSession(sessionName);
    expect(await adapter.listSessions()).toEqual([]);
  });
});

/** Pids dos `sleep 6061` deste teste. */
function sleepPids(): number[] {
  const out = execFileSync('/bin/ps', ['-eo', 'pid=,args='], { encoding: 'utf-8' });
  return out.split('\n').filter((line) => /^\s*\d+ sleep 6061$/.test(line)).map((line) => Number(line.trim().split(/\s+/)[0]));
}
