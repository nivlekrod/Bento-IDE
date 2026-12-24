import { describe, expect, it } from 'vitest';
import {
  type EnvironmentGateway,
  LruViewSlotPolicy,
  OpenTaskTabUseCase,
  type TaskTab,
  type TaskTabRepository,
  type WorkspaceRepository,
  type WorktreeGateway
} from '@bento/core-domain';
import { buildTabHandoff, LateTabsGateway, workspaceProjectLocator } from './buildTabHandoff';

function memoryRepo(): TaskTabRepository {
  const items = new Map<string, TaskTab>();
  return {
    findAll: async () => [...items.values()],
    findByProject: async (projectId) => [...items.values()].filter((tab) => tab.projectId === projectId),
    findById: async (tabId) => items.get(tabId) ?? null,
    save: async (tab) => void items.set(tab.id, tab),
    saveMany: async (tabs) => tabs.forEach((tab) => items.set(tab.id, tab)),
    delete: async (tabId) => void items.delete(tabId)
  };
}

const workspaceRepo = {
  findAll: async () => [{ id: 'ws', name: { value: 'Loja' }, projects: [{ id: 'p', name: 'Loja', path: { value: '/loja' } }] }],
  findById: async (id: string) =>
    id === 'ws' ? { projects: [{ id: 'p', name: 'Loja', path: { value: '/loja' }, sharedPaths: ['dados'], mainBranches: ['main'] }] } : null
} as unknown as WorkspaceRepository;

function harness(prepareFails = false, visible: string | null = null) {
  const repo = memoryRepo();
  const lru = new LruViewSlotPolicy(3);
  let seq = 0;
  const openTaskTab = new OpenTaskTabUseCase(repo, { terminal: { ensureSession: async () => undefined, killSession: async () => undefined, listSessions: async () => [] } }, lru, { next: () => `tab-${++seq}-abcdef` });
  const prompts: Array<string | undefined> = [];
  const events: unknown[] = [];
  const gateway = buildTabHandoff({
    taskTabRepo: repo,
    workspaceRepo,
    worktreeGateway: {} as WorktreeGateway,
    environment: {} as EnvironmentGateway,
    openTaskTab,
    claudeTerminal: {
      prepare: async (_tab, _restart, _resume, prompt) => {
        prompts.push(prompt);
        if (prepareFails) {
          throw new Error('sem claude');
        }
        return {} as never;
      }
    },
    sendToHost: (channel, payload) => void events.push([channel, payload]),
    tabSessions: { readAll: async () => (await repo.findAll()).map((tab) => ({ session: `${tab.tmuxSessionName}_claude`, alive: true, shellInFront: false })) },
    visibleTabId: () => visible
  });
  return { repo, openTaskTab, gateway, prompts, events, lru };
}

describe('open_tab no main', () => {
  it('sobe o Claude da aba nova uma vez, com o pedido e o cabeçalho, e avisa a barra sem trocar a ativa', async () => {
    const h = harness();
    const source = await h.openTaskTab.execute({ workspaceId: 'ws', projectId: 'p', projectName: 'Loja', projectRootPath: '/loja', title: 'Origem' });
    if (!source.ok) {
      throw new Error('não abriu');
    }
    const opened = await h.gateway.openTab(source.value.activeTab.id, { title: 'Nova', prompt: 'Revise o PR', folder: { kind: 'same' } });
    expect(opened).toMatchObject({ title: 'Nova', directory: '/loja', claudeStarted: true });
    expect(h.prompts).toHaveLength(1);
    expect(h.prompts[0]).toContain('aba "Origem"');
    expect(h.prompts[0]).toContain('Revise o PR');
    expect(h.events).toEqual([['bento:task-tabs:tabs-changed', { projectId: 'p' }]]);
    expect(h.lru.getMountedTabIds()).toEqual([source.value.activeTab.id]);
  });

  it('Claude que não sobe não desfaz a aba: a resposta diz que ele abre quando a pessoa entrar', async () => {
    const h = harness(true);
    const source = await h.openTaskTab.execute({ workspaceId: 'ws', projectId: 'p', projectName: 'Loja', projectRootPath: '/loja' });
    if (!source.ok) {
      throw new Error('não abriu');
    }
    const opened = await h.gateway.openTab(source.value.activeTab.id, { title: 'Nova', prompt: 'p', folder: { kind: 'same' } });
    expect(opened.claudeStarted).toBe(false);
    expect(await h.repo.findByProject('p')).toHaveLength(2);
  });

  it('projeto pelo registro de workspaces; o gateway tardio só responde depois de ligado', async () => {
    expect(await workspaceProjectLocator(workspaceRepo).locate('ws', 'p')).toEqual({ name: 'Loja', rootPath: '/loja', sharedPaths: ['dados'], mainBranches: ['main'] });
    expect(await workspaceProjectLocator(workspaceRepo).locate('ws', 'outro')).toBeNull();
    const late = new LateTabsGateway();
    expect(() => late.openTab('t', { title: 'x', prompt: 'p', folder: { kind: 'same' } })).toThrow('ainda está abrindo');
    late.bind(harness().gateway);
    await expect(late.openTab('nao-existe', { title: 'x', prompt: 'p', folder: { kind: 'same' } })).rejects.toThrow('não encontrado');
  });

  it('list_tabs: abas do workspace pelo registro, com a da tela e o Claude de cada uma; o tardio repassa', async () => {
    const h = harness(false, 'tab-2-abcdef');
    const source = await h.openTaskTab.execute({ workspaceId: 'ws', projectId: 'p', projectName: 'Loja', projectRootPath: '/loja', title: 'Origem' });
    if (!source.ok) {
      throw new Error('não abriu');
    }
    await h.gateway.openTab(source.value.activeTab.id, { title: 'Nova', prompt: 'p', folder: { kind: 'same' } });
    const late = new LateTabsGateway();
    late.bind(h.gateway);
    const listed = await late.listTabs(source.value.activeTab.id, false);
    expect(listed.workspaces.map((item) => [item.name, item.count])).toEqual([['Loja', 2]]);
    expect(listed.workspaces[0]?.tabs.map((tab) => [tab.title, tab.current, tab.visible, tab.claude])).toEqual([
      ['Origem', true, false, 'running'],
      ['Nova', false, true, 'running']
    ]);
  });
});
