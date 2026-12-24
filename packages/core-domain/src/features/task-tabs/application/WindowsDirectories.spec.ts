import { describe, expect, it } from 'vitest';
import { LruViewSlotPolicy } from '../domain/LruViewSlotPolicy';
import { sourceWorktreeFolder } from '../domain/TabHandoff';
import { TaskTab, type TaskTabCheckout } from '../domain/TaskTab';
import { type TaskTabRepository } from '../domain/TaskTabRepository';
import { TaskTabTitle } from '../domain/TaskTabTitle';
import { type TerminalSessionGateway } from '../domain/TerminalSessionGateway';
import { type WorktreeGateway } from '../domain/WorktreeGateway';
import { CloseTaskTabUseCase } from './CloseTaskTabUseCase';
import { OpenTaskTabUseCase } from './OpenTaskTabUseCase';
import { ReapOrphanEnvironmentsUseCase } from './ReapOrphanEnvironmentsUseCase';

/** O git devolve `C:/x`, o disco `C:\x` e a pessoa digita `c:\X`: tem de ser sempre a mesma pasta. */
const checkout = (directory: string): TaskTabCheckout => ({ repositoryPath: '.', directory, branchName: 'feat/x', baseBranch: 'main' });

function tab(id: string, index: number, workspaceDirectory: string, checkouts: ReadonlyArray<TaskTabCheckout> = []): TaskTab {
  const title = TaskTabTitle.create(`Aba ${index}`);
  if (!title.ok) {
    throw title.error;
  }
  return TaskTab.create({
    id,
    workspaceId: 'w',
    projectId: 'p',
    title: title.value,
    index,
    workspaceDirectory,
    branchName: null,
    isRootTab: true,
    tmuxSessionName: `bento_p_${index}`,
    portOffset: index,
    checkouts
  });
}

function repoOf(tabs: ReadonlyArray<TaskTab>): TaskTabRepository {
  const items = new Map(tabs.map((item) => [item.id, item]));
  return {
    findAll: async () => [...items.values()],
    findByProject: async () => [...items.values()],
    findById: async (id) => items.get(id) ?? null,
    save: async (item) => void items.set(item.id, item),
    saveMany: async (list) => list.forEach((item) => items.set(item.id, item)),
    delete: async (id) => void items.delete(id)
  };
}

const terminal: TerminalSessionGateway = { ensureSession: async () => undefined, killSession: async () => undefined, listSessions: async () => [] };

describe('pastas do Windows nas regras das abas', () => {
  it('na abertura não apaga ambiente em uso escrito de outro jeito', async () => {
    const discarded: string[] = [];
    const repo = repoOf([tab('t1', 1, 'C:\\flake', [checkout('C:\\flake\\worktrees\\Em-Uso\\backend')]), tab('t2', 2, 'c:/flake/worktrees/aberta')]);
    const reap = new ReapOrphanEnvironmentsUseCase(repo, {
      provision: () => Promise.reject(new Error('não usado')),
      unsharedCommits: async () => [],
      listEnvironments: async (root) => (root === 'C:\\flake' ? ['c:/flake/worktrees/em-uso', 'C:\\flake\\worktrees\\ABERTA', 'C:\\flake\\worktrees\\orfa'] : []),
      discard: async (dir) => {
        discarded.push(dir);
        return true;
      }
    });
    await reap.execute();
    expect(discarded).toEqual(['C:\\flake\\worktrees\\orfa']);
  });

  it('fechar não apaga worktree que outra aba usa com outra escrita', async () => {
    const removed: string[] = [];
    const repo = repoOf([tab('t1', 1, 'C:\\repo', [checkout('C:/repo/worktrees/x')]), tab('t2', 2, 'c:\\Repo\\worktrees\\X')]);
    const worktree: WorktreeGateway = {
      provision: () => Promise.reject(new Error('não usado')),
      hasUncommittedChanges: async () => false,
      unlinkSharedPaths: async () => 0,
      remove: async (dir) => void removed.push(dir)
    };
    const closed = await new CloseTaskTabUseCase(repo, { worktree, terminal }, new LruViewSlotPolicy(3)).execute({ tabId: 't1' });
    expect(closed.ok).toBe(true);
    expect(removed).toEqual([]);
  });

  it('a aba acha a worktree dela (e a pasta do ambiente) com outra escrita, e não a grava duas vezes', () => {
    const source = tab('t1', 1, 'C:\\repo', [checkout('C:\\repo\\worktrees\\env\\api')]);
    const project = { name: 'Repo', rootPath: 'C:\\repo', sharedPaths: [], mainBranches: [] };
    expect(sourceWorktreeFolder(source, project, 'c:/repo/worktrees/ENV/api/').branchName).toBe('feat/x');
    expect(sourceWorktreeFolder(source, project, 'c:/repo/worktrees/env').workspaceDirectory).toBe('C:\\repo\\worktrees\\env');
    expect(() => sourceWorktreeFolder(source, project, 'C:\\repo\\worktrees\\outra')).toThrow('não é uma worktree');
    source.addCheckouts([checkout('c:/repo/worktrees/env/API')]);
    expect(source.checkouts).toHaveLength(1);
    source.retargetBranch('c:/repo/worktrees/env/api', 'feat/x', 'feat/y');
    expect(source.checkouts[0]?.branchName).toBe('feat/y');
  });

  it('worktree sem branch dá o nome da pasta à aba', async () => {
    const existingWorktrees = { find: async () => ({ directory: 'C:\\wt\\Correção login', branchName: null }) };
    const open = new OpenTaskTabUseCase(repoOf([]), { terminal, existingWorktrees }, new LruViewSlotPolicy(3), { next: () => 'tab-1-abcdef' });
    const opened = await open.execute({ workspaceId: 'w', projectId: 'p', projectName: 'P', projectRootPath: 'C:\\repo', existingWorktreeDirectory: 'C:\\wt\\Correção login' });
    expect(opened.ok && opened.value.activeTab.title).toBe('Correção login');
  });
});
