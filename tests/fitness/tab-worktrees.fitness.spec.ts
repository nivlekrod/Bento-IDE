import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TOOLS_SETTINGS, LruViewSlotPolicy, OpenTaskTabUseCase, type TaskTab, type TaskTabRepository } from '@bento/core-domain';
import { buildClaudeCommand } from '../../packages/desktop-shell/src/main/features/task-tabs/infrastructure/claudeCommand';
import { REPO_ROOT } from './fitness-helpers';
import { productionSources } from './fitness-sources';

const OPEN_USE_CASE = 'packages/core-domain/src/features/task-tabs/application/OpenTaskTabUseCase.ts';
const read = (rel: string): string => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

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

describe('FF-42: worktree só pelo MCP do IDE, aba nova em segundo plano (R66)', () => {
  it('o "+" nunca cria worktree: abrir aba não chama provision de worktree nem de ambiente', async () => {
    expect(read(OPEN_USE_CASE)).not.toMatch(/\.provision\(/);
    const provisioned: string[] = [];
    const spy = { provision: async () => void provisioned.push('x') };
    const gateways = { terminal: { ensureSession: async () => undefined, killSession: async () => undefined, listSessions: async () => [] }, worktree: spy, environment: spy };
    let seq = 0;
    const open = new OpenTaskTabUseCase(memoryRepo(), gateways, new LruViewSlotPolicy(3), { next: () => `tab-${++seq}-abcdef` });
    const base = { workspaceId: 'w', projectId: 'p', projectName: 'P', projectRootPath: '/p' };
    await open.execute(base);
    const second = await open.execute({ ...base, baseBranch: 'main', repositories: [{ repositoryPath: 'api' }] });
    expect(second.ok && second.value.activeTab.workspaceDirectory).toBe('/p');
    expect(provisioned).toEqual([]);
  });

  it('a aba do open_tab nasce em segundo plano: a ativa e as views quentes não mudam', async () => {
    const repo = memoryRepo();
    const lru = new LruViewSlotPolicy(3);
    let seq = 0;
    const open = new OpenTaskTabUseCase(repo, { terminal: { ensureSession: async () => undefined, killSession: async () => undefined, listSessions: async () => [] } }, lru, { next: () => `tab-${++seq}-abcdef` });
    const base = { workspaceId: 'w', projectId: 'p', projectName: 'P', projectRootPath: '/p' };
    const active = await open.execute(base);
    const folder = { workspaceDirectory: '/p', branchName: null, baseBranch: null, isRootTab: true, keepsWorktree: false, checkouts: [], repositories: [] };
    const background = await open.openInBackground({ ...base, title: 'Nova' }, folder);
    expect(background.status).toBe('hibernated');
    expect(active.ok && lru.getMountedTabIds()).toEqual(active.ok ? [active.value.activeTab.id] : []);
  });

  it('git worktree add pelo Bash só é negado quando o MCP do IDE sobe junto', () => {
    const withMcp = JSON.stringify(buildClaudeCommand('claude', '/cfg/tab.json', DEFAULT_TOOLS_SETTINGS));
    const withoutMcp = JSON.stringify(buildClaudeCommand('claude', null, DEFAULT_TOOLS_SETTINGS));
    expect(withMcp).toContain('"Bash(git worktree add:*)"');
    expect(withoutMcp).not.toContain('worktree');
  });

  it('só o create_worktree (e o open_tab com new_worktree) chamam o gateway de worktrees da aba', () => {
    const callers = productionSources()
      .filter((file) => !/\.spec\.tsx?$/.test(file.rel) && /worktrees\.create\(/.test(file.content))
      .map((file) => file.rel)
      .sort();
    expect(callers).toEqual([
      'packages/core-domain/src/features/task-tabs/application/CreateTabWorktreeUseCase.ts',
      'packages/core-domain/src/features/task-tabs/application/OpenTabFromSessionUseCase.ts'
    ]);
  });
});
