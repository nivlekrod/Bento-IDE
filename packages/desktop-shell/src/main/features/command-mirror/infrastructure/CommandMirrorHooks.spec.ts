import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectMode, runClaudeHook, testClaudeHooks } from '@bento/test-support';
import { type ClaudeHook } from '../../../shared/claudeHooks';
import { IdeMcpRuntime } from '../../ide-mcp';
import { commandMirrorHookEntries, mergeHookEntries } from './CommandMirrorHooks';

describe('hook do Bash que alimenta o espelho', () => {
  const received: Array<{ tabId: string; body: unknown }> = [];
  let dir: string;
  let runtime: IdeMcpRuntime;
  const hookOf = (entry: Record<string, unknown> | undefined): ClaudeHook => (entry?.['hooks'] as [ClaudeHook])[0];

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bento hook d'ação & cia-"));
    runtime = new IdeMcpRuntime({
      directory: dir,
      bridge: { call: async () => null },
      resolveTab: async (id) => (id === 'tab-1' ? { workspaceDirectory: dir, projectDirectory: dir } : null),
      fileOrigin: { describe: async () => 'x' },
      resources: { forTab: () => Promise.reject(new Error('sem recursos')) },
      recordings: { toGif: () => Promise.reject(new Error('sem gif')), addFlow: () => Promise.reject(new Error('sem quadro')) },
      commandHooks: (tabId, body) => received.push({ tabId, body })
    });
  });

  afterAll(async () => {
    await runtime.stop();
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('só avisa o Bento: sai com 0, sem nada no stdout ou stderr, e o token fica num arquivo 0600', async () => {
    const auth = await runtime.writeHookAuth('tab-1');
    const [entry] = commandMirrorHookEntries(testClaudeHooks.notify(auth.url, auth.headerFile), testClaudeHooks.shellTools)['PreToolUse'] ?? [];
    const body = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: "echo 'olá, ação' && npm i" } };

    const result = await runClaudeHook(hookOf(entry), body);

    expect(result).toMatchObject({ code: 0, stdout: '', stderr: '' });
    expect(received).toEqual([{ tabId: 'tab-1', body }]);
    expectMode(auth.headerFile, 0o600);
    expect(JSON.stringify(entry)).not.toContain(fs.readFileSync(auth.headerFile, 'utf8').trim().split(' ').pop() ?? '<token>');
  });

  it('a rota responde vazio (204), nunca uma decisão; sem token, 401', async () => {
    const auth = await runtime.writeHookAuth('tab-1');
    const header = fs.readFileSync(auth.headerFile, 'utf8').trim().replace(/^Authorization: /, '');
    const ok = await fetch(auth.url, { method: 'POST', headers: { authorization: header }, body: '{}' });
    expect(ok.status).toBe(204);
    expect(await ok.text()).toBe('');
    expect((await fetch(auth.url, { method: 'POST', body: '{}' })).status).toBe(401);
  });

  it('com o Bento fechado, o hook continua mudo, sai com 0 e não segura o comando', async () => {
    const auth = await runtime.writeHookAuth('tab-1');
    await runtime.stop();
    const result = await runClaudeHook(testClaudeHooks.notify(auth.url, auth.headerFile), { x: 1 });
    expect(result).toMatchObject({ code: 0, stdout: '', stderr: '' });
    expect(result.ms).toBeLessThan(2500);
  });

  it('nenhuma entrada reescreve o comando nem decide permissão', () => {
    const entries = commandMirrorHookEntries(testClaudeHooks.notify('http://127.0.0.1:1/hooks/bash', '/x/tab.hook-auth'), testClaudeHooks.shellTools);
    const text = JSON.stringify(entries);
    expect(Object.keys(entries).sort()).toEqual(['PostToolUse', 'PostToolUseFailure', 'PreToolUse']);
    expect(text).not.toMatch(/updatedInput|permissionDecision|"type":"http"/);
  });

  it('junta hooks por evento sem perder os da Revisão', () => {
    const review = { PostToolUse: [{ matcher: 'Write' }] };
    const merged = mergeHookEntries(review, { PostToolUse: [{ matcher: 'Bash' }], PreToolUse: [{ matcher: 'Bash' }] }, null);
    expect(merged).toEqual({ PostToolUse: [{ matcher: 'Write' }, { matcher: 'Bash' }], PreToolUse: [{ matcher: 'Bash' }] });
  });
});
