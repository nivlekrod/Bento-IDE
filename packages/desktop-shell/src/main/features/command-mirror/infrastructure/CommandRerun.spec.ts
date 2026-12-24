import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { windowsPending } from '@bento/test-support';
import { type EnsureTerminalSessionRequest } from '@bento/core-domain';
import { CommandRerun, rerunScript } from './CommandRerun';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-rerun-'));
});

afterEach(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

function harness() {
  const sessions: EnsureTerminalSessionRequest[] = [];
  const adopted: string[] = [];
  const begin = vi.fn(async () => 'novo-id');
  const settle = vi.fn(async () => undefined);
  const rerun = new CommandRerun({
    tabOf: async (tabId) => (tabId === 'tab-1' ? { tmuxSessionName: 'bento_p_1_ab12', workspaceDirectory: dir, index: 1, portOffset: 0 } : null),
    terminals: { ensureSession: async (request) => void sessions.push(request) },
    numbers: { nextSession: async () => 'bento_p_1_ab12_cmd4' },
    adopt: async (_tabId, session) => void adopted.push(session.title),
    history: { begin, settle },
    now: () => 99
  });
  return { rerun, sessions, adopted, begin, settle };
}

describe('CommandRerun ("Rodar de novo")', () => {
  it('abre um terminal de comando na pasta original, com registro novo que herda a marca; o antigo sai dos interrompidos', async () => {
    const { rerun, sessions, adopted, begin, settle } = harness();
    const ok = await rerun.rerun('tab-1', { id: 'velho', command: 'npm run dev', cwd: dir, status: 'desligado', autoRestart: true });
    expect(ok).toBe(true);
    expect(sessions).toMatchObject([{ sessionName: 'bento_p_1_ab12_cmd4', workingDirectory: dir, keepOutputOnExit: true }]);
    expect(begin).toHaveBeenCalledWith('tab-1', { startedAt: 99, command: 'npm run dev', cwd: dir, autoRestart: true });
    expect(settle).toHaveBeenCalledWith('tab-1', ['velho'], 'interrompido');
    expect(adopted).toEqual(['npm run']);
  });

  it('pasta que sumiu vira a pasta da aba; aba desconhecida e comando com segredo trocado não rodam', async () => {
    const { rerun, sessions } = harness();
    await rerun.rerun('tab-1', { id: 'a', command: 'yarn watch', cwd: path.join(dir, 'sumiu'), status: 'ok' });
    expect(sessions[0]?.workingDirectory).toBe(dir);
    expect(await rerun.rerun('outra', { id: 'b', command: 'yarn watch', cwd: dir, status: 'desligado' })).toBe(false);
    expect(await rerun.rerun('tab-1', { id: 'c', command: 'curl -H "x: <segredo:TOKEN>" api', cwd: dir, status: 'desligado' })).toBe(false);
    expect(sessions).toHaveLength(1);
  });

  windowsPending('M4', 'roteiro do comando em PowerShell').it('o roteiro roda o comando como está (aspas e $ intactos) e mostra o código de saída', () => {
    const command = `printf '%s\\n' "it's $HOME" && exit 3`;
    const out = execFileSync('/bin/sh', ['-c', rerunScript("/pasta d'ela", command)], { encoding: 'utf8', env: { ...process.env, HOME: '/casa' } });
    expect(out).toContain("/pasta d'ela");
    expect(out).toContain("it's /casa");
    expect(out).toContain('● fim (código 3)');
  });
});
