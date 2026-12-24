import { describe, expect, it } from 'vitest';
import { TaskTab } from '../../task-tabs/domain/TaskTab';
import { TaskTabTitle } from '../../task-tabs/domain/TaskTabTitle';
import { type TaskTabRepository } from '../../task-tabs/domain/TaskTabRepository';
import { Project } from '../../workspaces/domain/Project';
import { ProjectPath } from '../../workspaces/domain/ProjectPath';
import { Workspace } from '../../workspaces/domain/Workspace';
import { WorkspaceName } from '../../workspaces/domain/WorkspaceName';
import { type WorkspaceRepository } from '../../workspaces/domain/WorkspaceRepository';
import { type SessionPaneState } from '../domain/TabSessionStates';
import { ListOpenTabsUseCase } from './ListOpenTabsUseCase';

interface TabSpec {
  readonly id: string;
  readonly workspace: string;
  readonly index: number;
  readonly dir?: string;
  readonly branch?: string;
}

function tab(spec: TabSpec): TaskTab {
  const title = TaskTabTitle.create(`Aba ${spec.id}`);
  if (!title.ok) {
    throw new Error('título inválido no teste');
  }
  return TaskTab.create({
    id: spec.id,
    workspaceId: spec.workspace,
    projectId: `p-${spec.workspace}`,
    title: title.value,
    index: spec.index,
    workspaceDirectory: spec.dir ?? `/w/${spec.workspace}`,
    branchName: spec.branch ?? null,
    isRootTab: spec.dir === undefined,
    tmuxSessionName: `bento_${spec.id}`,
    portOffset: spec.index
  });
}

function workspace(id: string, name: string, directory = `/w/${id}`): Workspace {
  const parsedName = WorkspaceName.create(name);
  const folder = ProjectPath.create(directory);
  if (!parsedName.ok || !folder.ok) {
    throw new Error('dados inválidos no teste');
  }
  return Workspace.create({ id, name: parsedName.value, projects: [Project.create({ id: `p-${id}`, path: folder.value })] });
}

const pane = (session: string, alive = true, shellInFront = false): SessionPaneState => ({ session, alive, shellInFront });

function harness(tabs: ReadonlyArray<TaskTab>, panes: ReadonlyArray<SessionPaneState>, limit?: number, registered = [workspace('a', 'Loja'), workspace('b', 'Bento')]) {
  const writes: string[] = [];
  const repository: TaskTabRepository = {
    findAll: async () => tabs,
    findByProject: async () => tabs,
    findById: async (id) => tabs.find((item) => item.id === id) ?? null,
    save: async () => void writes.push('save'),
    saveMany: async () => void writes.push('saveMany'),
    delete: async () => void writes.push('delete')
  };
  const workspaces: WorkspaceRepository = {
    findAll: async () => registered,
    findById: async () => null,
    save: async () => void writes.push('ws.save'),
    delete: async () => void writes.push('ws.delete'),
    saveOrder: async () => void writes.push('ws.order')
  };
  let reads = 0;
  const sessions = { readAll: async () => (reads++, panes) };
  const useCase = new ListOpenTabsUseCase({ tabs: repository, workspaces, sessions, ...(limit ? { limit } : {}) });
  return { useCase, writes, reads: () => reads };
}

const TABS = [
  tab({ id: 'b2', workspace: 'b', index: 2, dir: '/w/b/worktrees/pix', branch: 'feat/pix' }),
  tab({ id: 'b1', workspace: 'b', index: 1 }),
  tab({ id: 'a1', workspace: 'a', index: 1 })
];

describe('ListOpenTabsUseCase', () => {
  it('lista só o workspace da aba que pergunta, em ordem, com current, visible, pasta e worktree', async () => {
    const h = harness(TABS, [pane('bento_b1'), pane('bento_b1_claude')]);
    const listed = await h.useCase.execute({ callerTabId: 'b2', all: false, visibleTabId: 'b1' });
    expect(listed.total).toBe(2);
    expect(listed.workspaces).toHaveLength(1);
    const [only] = listed.workspaces;
    expect(only).toMatchObject({ id: 'b', name: 'Bento', folders: ['/w/b'], count: 2 });
    expect(only?.tabs.map((item) => item.id)).toEqual(['b1', 'b2']);
    expect(only?.tabs[0]).toMatchObject({ current: false, visible: true, dir: '.', worktree: false, branch: null, terminal: true, claude: 'running' });
    expect(only?.tabs[1]).toMatchObject({ current: true, visible: false, dir: 'worktrees/pix', worktree: true, branch: 'feat/pix', terminal: false });
  });

  it('all: todos os workspaces, o da aba que pergunta primeiro', async () => {
    const listed = await harness(TABS, []).useCase.execute({ callerTabId: 'a1', all: true, visibleTabId: null });
    expect(listed.workspaces.map((item) => [item.name, item.count])).toEqual([['Loja', 1], ['Bento', 2]]);
    expect(listed.total).toBe(3);
  });

  it('Claude rodando, encerrado (shell na frente ou pane morto) ou ausente; conta só comandos vivos da aba', async () => {
    const panes = [
      pane('bento_a1_claude', true, true),
      pane('bento_b1_claude', false),
      pane('bento_b2_claude'),
      pane('bento_b2_cmd1'),
      pane('bento_b2_cmd2', false),
      pane('bento_b2_cmd3'),
      pane('bento_b22_cmd1'),
      pane('solta_claude')
    ];
    const listed = await harness([...TABS, tab({ id: 'c1', workspace: 'b', index: 3 })], panes).useCase.execute({ callerTabId: 'a1', all: true, visibleTabId: null });
    const byId = new Map(listed.workspaces.flatMap((item) => item.tabs).map((item) => [item.id, item]));
    expect(byId.get('a1')?.claude).toBe('exited');
    expect(byId.get('b1')?.claude).toBe('exited');
    expect(byId.get('b2')).toMatchObject({ claude: 'running', commands: 2 });
    expect(byId.get('c1')).toMatchObject({ claude: 'absent', commands: 0, terminal: false });
    expect([...byId.keys()]).not.toContain('solta');
  });

  it('corta no limite e diz quantas havia; só lê (uma leitura do tmux, nada gravado)', async () => {
    const h = harness(TABS, [], 2);
    const listed = await h.useCase.execute({ callerTabId: 'a1', all: true, visibleTabId: null });
    expect(listed).toMatchObject({ total: 3, shown: 2 });
    expect(listed.workspaces.map((item) => [item.count, item.tabs.length])).toEqual([[1, 1], [2, 1]]);
    expect(h.reads()).toBe(1);
    expect(h.writes).toEqual([]);
  });

  it('aba que pergunta fora do registro: erro, nada listado', async () => {
    await expect(harness(TABS, []).useCase.execute({ callerTabId: 'x', all: true, visibleTabId: null })).rejects.toThrow(/não encontrada/);
  });

  it('projeto do Windows: a pasta da aba é relativa e com /, escrita em qualquer caixa', async () => {
    const root = 'C:\\Projetos\\Loja São José';
    const tabs = [tab({ id: 'raiz', workspace: 'a', index: 1, dir: 'c:\\projetos\\loja são josé' }), tab({ id: 'pix', workspace: 'a', index: 2, dir: `${root}\\worktrees\\pix` })];
    const { useCase } = harness(tabs, [], undefined, [workspace('a', 'Loja', root)]);
    const listed = await useCase.execute({ callerTabId: 'raiz', all: false, visibleTabId: null });
    expect(listed.workspaces[0]?.tabs.map((item) => [item.dir, item.worktree])).toEqual([['.', false], ['worktrees/pix', true]]);
  });
});
