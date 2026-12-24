import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ManageWorkspaceRemindersUseCase, reminderElementId, TaskTab, TaskTabTitle, type TaskTabRepository } from '@bento/core-domain';
import { JsonFileAgentBoardRepository } from '../../agents';
import { JsonFileWorkspaceRepository } from '../../workspaces/infrastructure/JsonFileWorkspaceRepository';
import { handleRpcMessage } from './McpProtocol';
import { TOOL_HINT_GROUPS, toolHints } from './toolHints';
import { type ToolContext } from './ToolTypes';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

function tab(id: string, workspaceId: string): TaskTab {
  const title = TaskTabTitle.create(`Aba ${id}`);
  if (!title.ok) {
    throw new Error('título inválido no teste');
  }
  return TaskTab.create({ id, workspaceId, projectId: 'p', title: title.value, index: 1, workspaceDirectory: '/p', branchName: null, isRootTab: true, tmuxSessionName: `s_${id}`, portOffset: 1 });
}

/** Registro e Quadro de verdade (arquivos numa pasta temporária); só as abas ficam em memória. */
async function harness() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-reminders-'));
  dirs.push(dir);
  const registry = path.join(dir, 'registry.json');
  const legacy = [{ id: 'w1', name: 'W1', projects: [], createdAt: 'c', reminders: ['tag antiga'] }, { id: 'w2', name: 'W2', projects: [], createdAt: 'c' }];
  await fs.writeFile(registry, JSON.stringify({ version: 1, workspaces: legacy }));
  const tabs = [tab('t1', 'w1'), tab('t2', 'w2')];
  const tabRepo: TaskTabRepository = { findAll: async () => tabs, findByProject: async () => tabs, findById: async (id) => tabs.find((item) => item.id === id) ?? null, save: async () => undefined, saveMany: async () => undefined, delete: async () => undefined };
  const sent: string[] = [];
  const boardsDir = path.join(dir, 'agent-boards');
  const useCase = new ManageWorkspaceRemindersUseCase({
    workspaces: new JsonFileWorkspaceRepository(registry),
    tabs: tabRepo,
    boards: new JsonFileAgentBoardRepository(boardsDir),
    notifier: { flowAdded: (id) => void sent.push(`board:${id}`), remindersChanged: (id) => void sent.push(`list:${id}`) },
    newId: () => `r${sent.length}`
  });
  const context = (tabId: string): ToolContext => ({
    tabId,
    workspaceDirectory: '/p',
    projectDirectory: '/p',
    bridge: { call: async () => null },
    fileOrigin: { describe: async () => '' },
    resources: { forTab: () => Promise.reject(new Error('x')) },
    recordings: {
      toGif: () => Promise.reject(new Error('x')),
      addFlow: () => Promise.reject(new Error('x')),
      reminders: { list: (id) => useCase.list({ tabId: id }), add: (id, input) => useCase.add({ tabId: id }, input), update: (id, rid, patch) => useCase.update({ tabId: id }, rid, patch), remove: (id, rid) => useCase.remove({ tabId: id }, rid) }
    }
  });
  const call = async (name: string, args: unknown, tabId = 't2') => {
    const reply = await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, context(tabId));
    const result = (reply as { result: { content: Array<{ text: string }>; isError?: boolean } }).result;
    return { text: result.content[0]?.text ?? '', isError: result.isError === true };
  };
  const board = async (workspaceId: string) => {
    const raw = await fs.readFile(path.join(boardsDir, `${workspaceId}.excalidraw`), 'utf8').catch(() => '{"elements":[]}');
    return (JSON.parse(raw) as { elements: Array<Record<string, unknown>> }).elements;
  };
  return { call, board, sent, useCase, registry };
}

describe('ferramentas de lembrete do MCP com registro e Quadro reais (R79)', () => {
  it('add → cartão no arquivo do Quadro do workspace da aba; update, list e remove respondem curto', async () => {
    const h = await harness();
    const added = await h.call('add_reminder', { title: 'Deploy', text: '- [ ] banco\n- [x] build' });
    const { id } = JSON.parse(added.text) as { id: string };
    expect(JSON.parse(added.text)).toEqual({ id, title: 'Deploy', board: 'cartão na área Lembretes do Quadro' });
    const body = (await h.board('w2')).find((element) => element['id'] === reminderElementId(id, 'body'));
    expect(body?.['originalText']).toBe('☐ banco\n☑ build');
    expect(await h.board('w1')).toEqual([]);
    expect(JSON.parse((await h.call('update_reminder', { id, done: true })).text)).toEqual({ id, title: 'Deploy', done: true, text: '- [ ] banco - [x] build' });
    expect(JSON.parse((await h.call('list_reminders', { done: false })).text)).toEqual({ open: 0, done: 1, reminders: [] });
    expect(JSON.parse((await h.call('remove_reminder', { id })).text)).toEqual({ removed: 'Deploy' });
    expect((await h.board('w2')).filter((element) => element['isDeleted'] !== true)).toEqual([]);
    expect(h.sent).toContain('list:w2');
  });

  it('só o workspace da aba: id de outro workspace não existe; tag antiga aparece migrada', async () => {
    const h = await harness();
    const [legacy] = await h.useCase.list({ workspaceId: 'w1' });
    const other = await h.call('update_reminder', { id: legacy?.id, done: true }, 't2');
    expect(other.isError).toBe(true);
    expect(JSON.parse((await h.call('list_reminders', {}, 't1')).text).reminders).toEqual([{ id: legacy?.id, title: 'tag antiga' }]);
  });

  it('recusa título longo, update vazio e parâmetro fora do esquema; só list_reminders é só leitura', async () => {
    const h = await harness();
    expect((await h.call('add_reminder', { title: 'x'.repeat(41) })).isError).toBe(true);
    expect((await h.call('add_reminder', { title: 'ok', workspaceId: 'w1' })).isError).toBe(true);
    expect((await h.call('update_reminder', { id: 'abc' })).isError).toBe(true);
    expect([...TOOL_HINT_GROUPS.READ_ONLY].filter((name) => name.includes('reminder'))).toEqual(['list_reminders']);
    expect(toolHints('remove_reminder')).toMatchObject({ annotations: { destructiveHint: true } });
  });

  it('quadro → lembrete com o arquivo real: a cena gravada pela janela atualiza o texto do lembrete', async () => {
    const h = await harness();
    const created = await h.useCase.add({ workspaceId: 'w2' }, { title: 'PR', text: '- [ ] revisar' });
    const scene = (await h.board('w2')).map((element) =>
      element['id'] === reminderElementId(created.id, 'body') ? { ...element, originalText: '☑ revisar' } : element
    );
    expect(await h.useCase.applyBoardEdits('w2', JSON.stringify({ type: 'excalidraw', elements: scene }))).toBe(1);
    const saved = JSON.parse(await fs.readFile(h.registry, 'utf8')) as { workspaces: Array<{ reminders?: Array<{ text?: string }> }> };
    expect(saved.workspaces[1]?.reminders?.[0]?.text).toBe('- [x] revisar');
  });
});
