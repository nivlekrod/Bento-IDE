import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseSessionPanes, TmuxTabSessionStateAdapter } from './TmuxTabSessionStateAdapter';

const execFileAsync = promisify(execFile);
const TMUX = '/usr/bin/tmux';
const hasTmux = fs.existsSync(TMUX);

let dir: string;
let socket: string;

async function tmux(...args: string[]): Promise<void> {
  await execFileAsync(TMUX, ['-S', socket, ...args]);
}

async function pause(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

describe('parseSessionPanes', () => {
  it('lê pane vivo/morto e shell na frente; o sh que sobe o Claude não conta como shell', () => {
    const rows = parseSessionPanes('t_claude\t0\tsh\nt_claude2\t0\t-fish\nt_cmd1\t1\tsh\nlixo\n\tx\t0\n');
    expect(rows).toEqual([
      { session: 't_claude', alive: true, shellInFront: false },
      { session: 't_claude2', alive: true, shellInFront: true },
      { session: 't_cmd1', alive: false, shellInFront: false }
    ]);
  });
});

// Fluxo real, sem janela: tmux de verdade num socket temporário, como o Claude sobe na aba
// (`sh -c 'claude; exec bash'`), com `sleep` no lugar do Claude.
describe.skipIf(!hasTmux)('TmuxTabSessionStateAdapter com tmux real', () => {
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-list-tabs-'));
    socket = path.join(dir, 'tmux.sock');
  });

  afterAll(async () => {
    await tmux('kill-server').catch(() => undefined);
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('sem servidor do tmux: lista vazia, sem erro', async () => {
    expect(await new TmuxTabSessionStateAdapter(path.join(dir, 'nada.sock')).readAll()).toEqual([]);
  });

  it('numa chamada: terminal, Claude rodando, Claude que saiu e comando que terminou', async () => {
    await tmux('new-session', '-d', '-s', 'aba', 'sh', '-c', 'exec bash --norc');
    await tmux('new-session', '-d', '-s', 'aba_claude', 'sh', '-c', 'sleep 300; exec bash --norc');
    await tmux('new-session', '-d', '-s', 'outra_claude', 'sh', '-c', 'true; exec bash --norc');
    await tmux('new-session', '-d', '-s', 'aba_cmd1', 'sh', '-c', 'true', ';', 'set-option', '-w', '-t', 'aba_cmd1', 'remain-on-exit', 'on');
    await tmux('new-session', '-d', '-s', 'aba_cmd2', 'sleep', '300');
    await pause(800);

    const rows = await new TmuxTabSessionStateAdapter(socket).readAll();
    const bySession = new Map(rows.map((row) => [row.session, row]));
    expect(bySession.get('aba')).toEqual({ session: 'aba', alive: true, shellInFront: true });
    expect(bySession.get('aba_claude')).toMatchObject({ alive: true, shellInFront: false });
    expect(bySession.get('outra_claude')).toMatchObject({ alive: true, shellInFront: true });
    expect(bySession.get('aba_cmd1')).toMatchObject({ alive: false });
    expect(bySession.get('aba_cmd2')).toMatchObject({ alive: true });
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(['alive', 'session', 'shellInFront']);
  });

  it('tmux que não responde por outro motivo: erro, nunca "sem sessões"', async () => {
    const adapter = new TmuxTabSessionStateAdapter(socket, path.join(dir, 'tmux-inexistente'));
    await expect(adapter.readAll()).rejects.toThrow(/sessões do tmux/);
  });
});
