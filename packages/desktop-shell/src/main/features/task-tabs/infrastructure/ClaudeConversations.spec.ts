import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectMode } from '@bento/test-support';
import { ClaudeConversations } from './ClaudeConversations';

const A = '5f0c3c1e-0000-4000-8000-000000000001';
const B = '5f0c3c1e-0000-4000-8000-000000000002';
let dir = '';
let file = '';

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-conversations-'));
  file = path.join(dir, 'bento', 'claude-conversations.json');
});

afterEach(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('ClaudeConversations', () => {
  it('guarda o id por aba (0600) e lê de novo depois de reabrir o app', async () => {
    const store = new ClaudeConversations(file);
    await store.set('tab-1', A);
    await store.set('tab-2', B);
    expectMode(file, 0o600);
    const reopened = new ClaudeConversations(file);
    expect(await reopened.get('tab-1')).toBe(A);
    expect(await reopened.get('tab-2')).toBe(B);
    expect(await reopened.get('tab-3')).toBeNull();
  });

  it('o hook atualiza a conversa da aba (/clear troca o id); corpo sem id válido é ignorado', async () => {
    const store = new ClaudeConversations(file);
    await store.set('tab-1', A);
    store.observe('tab-1', { hook_event_name: 'SessionStart', source: 'clear', session_id: B });
    store.observe('tab-1', { session_id: '../../etc' });
    store.observe('tab-1', null);
    await store.set('tab-1', 'não é uuid');
    expect(await store.get('tab-1')).toBe(B);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('etc');
  });

  it('aba fechada perde o id; arquivo quebrado vale como vazio', async () => {
    const store = new ClaudeConversations(file);
    await store.set('tab-1', A);
    await store.set('tab-2', B);
    await store.forgetExcept(new Set(['tab-2']));
    expect(await new ClaudeConversations(file).get('tab-1')).toBeNull();
    fs.writeFileSync(file, '{quebrado');
    expect(await new ClaudeConversations(file).get('tab-2')).toBeNull();
  });
});
