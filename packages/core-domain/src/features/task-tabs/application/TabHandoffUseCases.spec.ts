import { describe, expect, it } from 'vitest';
import { LruViewSlotPolicy } from '../domain/LruViewSlotPolicy';
import { type CreatedWorktrees, type CreateWorktreesRequest, type TabWorktreeGateway } from '../domain/TabWorktreeGateway';
import { type TaskTab } from '../domain/TaskTab';
import { type TaskTabRepository } from '../domain/TaskTabRepository';
import { type TerminalSessionGateway } from '../domain/TerminalSessionGateway';
import { CreateTabWorktreeUseCase } from './CreateTabWorktreeUseCase';
import { OpenTabFromSessionUseCase } from './OpenTabFromSessionUseCase';
import { OpenTaskTabUseCase } from './OpenTaskTabUseCase';

const ROOT = '/home/dev/loja';

function memoryRepo(failSave: { on: boolean }): TaskTabRepository {
  const items = new Map<string, TaskTab>();
  return {
    findAll: async () => [...items.values()],
    findByProject: async (projectId) => [...items.values()].filter((tab) => tab.projectId === projectId),
    findById: async (tabId) => items.get(tabId) ?? null,
    save: async (tab) => {
      if (failSave.on) {
        throw new Error('disco cheio');
      }
      items.set(tab.id, tab);
    },
    saveMany: async (tabs) => tabs.forEach((tab) => items.set(tab.id, tab)),
    delete: async (tabId) => void items.delete(tabId)
  };
}

function harness() {
  const failSave = { on: false };
  const repo = memoryRepo(failSave);
  const requests: CreateWorktreesRequest[] = [];
  const discarded: CreatedWorktrees[] = [];
  const setups: string[] = [];
  const worktrees: TabWorktreeGateway = {
    create: async (request) => {
      requests.push(request);
      const directory = `${request.projectRootPath}/worktrees/${request.task}`;
      return { directory, checkouts: [{ repositoryPath: '.', directory, branchName: request.branchName, baseBranch: request.baseBranch ?? null }] };
    },
    discard: async (created) => void discarded.push(created),
    setup: async (_root, directory) => void setups.push(directory)
  };
  const projects = {
    locate: async (_workspaceId: string, projectId: string) =>
      projectId === 'loja' ? { name: 'Loja', rootPath: ROOT, sharedPaths: ['dados'], mainBranches: ['main', 'develop'] } : null
  };
  const sessions: string[] = [];
  const terminal: TerminalSessionGateway = { ensureSession: async (req) => void sessions.push(req.sessionName), killSession: async () => undefined, listSessions: async () => sessions };
  const lru = new LruViewSlotPolicy(3);
  let seq = 0;
  const openTab = new OpenTaskTabUseCase(repo, { terminal }, lru, { next: () => `tab-${++seq}-abcdef` });
  const create = new CreateTabWorktreeUseCase(repo, worktrees, projects);
  const handoff = new OpenTabFromSessionUseCase({ repository: repo, openTab, worktrees, projects, automaticSharedPaths: ['.claude/skills'] });
  return { repo, openTab, create, handoff, requests, discarded, setups, sessions, failSave, lru };
}

async function sourceTab(h: ReturnType<typeof harness>, baseBranch?: string) {
  const opened = await h.openTab.execute({ workspaceId: 'ws', projectId: 'loja', projectName: 'Loja', projectRootPath: ROOT, title: 'Origem', ...(baseBranch ? { baseBranch } : {}) });
  if (!opened.ok) {
    throw new Error('não abriu');
  }
  return opened.value.activeTab;
}

describe('create_worktree', () => {
  it('cria no projeto da aba, com a base da aba ou a principal, e grava na aba que pediu', async () => {
    const h = harness();
    const tab = await sourceTab(h);
    const output = await h.create.execute(tab.id, { task: 'feat/login' });
    expect(h.requests[0]).toMatchObject({ projectRootPath: ROOT, branchName: 'feat/login', baseBranch: 'main', sharedPaths: ['dados'] });
    expect(output.tab.checkouts).toEqual(output.created.checkouts);
    expect((await h.repo.findById(tab.id))?.checkouts.map((item) => item.branchName)).toEqual(['feat/login']);

    const fromDevelop = await sourceTab(h, 'develop');
    await h.create.execute(fromDevelop.id, { task: 'fix', branchName: 'fix/carrinho' });
    expect(h.requests[1]).toMatchObject({ baseBranch: 'develop', branchName: 'fix/carrinho' });
  });

  it('nome de branch ou de base inválido, ou repositórios demais, falham antes de criar; base do servidor passa', async () => {
    const h = harness();
    const tab = await sourceTab(h);
    await expect(h.create.execute(tab.id, { task: 'x', branchName: '../fora' })).rejects.toThrow('branch inválido');
    await expect(h.create.execute(tab.id, { task: 'x', repositories: ['a', 'b', 'c', 'd'] })).rejects.toThrow('No máximo 3');
    await expect(h.create.execute(tab.id, { task: 'x', baseBranch: '-x' })).rejects.toThrow('base inválido');
    expect(h.requests).toEqual([]);
    await h.create.execute(tab.id, { task: 'y', baseBranch: 'origin/desenvolvimento' });
    expect(h.requests[0]).toMatchObject({ baseBranch: 'origin/desenvolvimento' });
  });

  it('aba que não é de projeto conhecido não cria nada', async () => {
    const h = harness();
    await expect(h.create.execute('nao-existe', { task: 'x' })).rejects.toThrow('não encontrado');
    expect(h.requests).toEqual([]);
  });

  it('falha ao gravar na aba desfaz a worktree criada', async () => {
    const h = harness();
    const tab = await sourceTab(h);
    h.failSave.on = true;
    await expect(h.create.execute(tab.id, { task: 'quebra' })).rejects.toThrow('disco cheio');
    expect(h.discarded.map((item) => item.directory)).toEqual([`${ROOT}/worktrees/quebra`]);
  });
});

describe('open_tab', () => {
  it('abre uma aba em segundo plano no mesmo projeto: a ativa não muda e o pedido leva a origem', async () => {
    const h = harness();
    const source = await sourceTab(h);
    await h.create.execute(source.id, { task: 'feat/login' });
    const output = await h.handoff.execute({ sourceTabId: source.id, title: 'Testes', prompt: 'Rode os testes do login', folder: { kind: 'same' } });

    expect(output.tab).toMatchObject({ workspaceId: 'ws', projectId: 'loja', workspaceDirectory: ROOT, status: 'hibernated', title: 'Testes' });
    expect(h.lru.getMountedTabIds()).toEqual([source.id]);
    expect((await h.repo.findById(source.id))?.status).toBe('active');
    expect(h.sessions).toContain(output.tab.tmuxSessionName);
    expect((await h.repo.findByProject('loja')).length).toBe(2);
    expect(output.prompt).toContain('aba "Origem"');
    expect(output.prompt).toContain(`${ROOT}/worktrees/feat/login (branch feat/login, de main)`);
    expect(output.prompt).toContain('.claude/skills, dados');
    expect(output.prompt.endsWith('Rode os testes do login')).toBe(true);
  });

  it('worktree: só uma gravada na aba de origem, que a aba nova não apaga ao fechar', async () => {
    const h = harness();
    const source = await sourceTab(h);
    const { created } = await h.create.execute(source.id, { task: 'api' });
    await expect(h.handoff.execute({ sourceTabId: source.id, title: 'X', prompt: 'p', folder: { kind: 'worktree', directory: '/etc' } })).rejects.toThrow('não é uma worktree');
    const output = await h.handoff.execute({ sourceTabId: source.id, title: 'API', prompt: 'p', folder: { kind: 'worktree', directory: `${created.directory}/` } });
    expect(output.tab).toMatchObject({ workspaceDirectory: created.directory, keepsWorktree: true, checkouts: [] });
    expect(h.setups).toEqual([created.directory]);
  });

  it('new_worktree: cria a worktree para a aba nova (gravada nela, não na de origem)', async () => {
    const h = harness();
    const source = await sourceTab(h);
    const output = await h.handoff.execute({ sourceTabId: source.id, title: 'Nova', prompt: 'p', folder: { kind: 'new_worktree', wish: { task: 'feat-x' } } });
    expect(output.tab.workspaceDirectory).toBe(`${ROOT}/worktrees/feat-x`);
    expect(output.tab.checkouts.map((item) => item.branchName)).toEqual(['feat-x']);
    expect((await h.repo.findById(source.id))?.checkouts).toEqual([]);
  });

  it('falha ao abrir a aba desfaz a worktree criada para ela; pedido vazio nem começa', async () => {
    const h = harness();
    const source = await sourceTab(h);
    await expect(h.handoff.execute({ sourceTabId: source.id, title: ' ', prompt: 'p', folder: { kind: 'new_worktree', wish: { task: 'y' } } })).rejects.toThrow('título');
    expect(h.discarded.map((item) => item.directory)).toEqual([`${ROOT}/worktrees/y`]);
    await expect(h.handoff.execute({ sourceTabId: source.id, title: 'Z', prompt: '  ', folder: { kind: 'same' } })).rejects.toThrow('prompt');
    expect((await h.repo.findByProject('loja')).length).toBe(1);
  });
});
