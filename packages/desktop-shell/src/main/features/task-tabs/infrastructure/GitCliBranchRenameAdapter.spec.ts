import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit } from '@bento/test-support';
import { RenameTaskUseCase, TaskTab, type TaskTabRepository, TaskTabTitle } from '@bento/core-domain';
import { GitCliBranchRenameAdapter } from './GitCliBranchRenameAdapter';

const exec = promisify(execFile);
const cleanup: string[] = [];
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

const sh = async (cwd: string, ...args: string[]) =>
  (await exec(GIT_BINARY, ['-C', cwd, '-c', 'user.email=r@r.r', '-c', 'user.name=r', ...args])).stdout.trim();

/** Repositório com um commit e uma worktree em `worktrees/<branch>`, na branch nova. */
async function repoWithWorktree(base: string, name: string, branch: string): Promise<{ readonly repo: string; readonly worktree: string }> {
  const repo = path.join(base, name);
  await fs.mkdir(repo, { recursive: true });
  await fs.writeFile(path.join(repo, 'README.md'), name);
  await sh(repo, 'init', '-q', '-b', 'main');
  await sh(repo, 'add', '-A');
  await sh(repo, 'commit', '-q', '-m', 'init');
  const worktree = path.join(repo, 'worktrees', branch);
  await sh(repo, 'worktree', 'add', '-q', '-b', branch, worktree, 'main');
  await sh(repo, 'config', `branch.${branch}.remote`, 'origin');
  return { repo, worktree };
}

describe('GitCliBranchRenameAdapter (git real)', () => {
  it('git branch -m na worktree: o HEAD dela acompanha, a pasta fica e o upstream vai junto', async () => {
    const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bento-rename-')));
    cleanup.push(base);
    const { repo, worktree } = await repoWithWorktree(base, 'loja', 'login');
    const adapter = new GitCliBranchRenameAdapter(testGit);

    await adapter.rename(worktree, 'login', 'feat/ajuste-login');

    expect(await sh(worktree, 'branch', '--show-current')).toBe('feat/ajuste-login');
    expect(await sh(repo, 'branch', '--list', 'login')).toBe('');
    expect(await sh(repo, 'config', 'branch.feat/ajuste-login.remote')).toBe('origin');
    expect(await sh(worktree, 'status', '--porcelain')).toBe('');
    await expect(adapter.rename(worktree, 'feat/ajuste-login', 'main')).rejects.toThrow('Já existe a branch "main"');
    await expect(adapter.rename(worktree, 'sumiu', 'x')).rejects.toThrow('não existe mais');
    await expect(adapter.rename(worktree, 'feat/ajuste-login', 'ruim..nome')).rejects.toThrow('inválido');
  });

  it('com o use case: o segundo repositório falha e o primeiro volta ao nome antigo', async () => {
    const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bento-rename-')));
    cleanup.push(base);
    const api = await repoWithWorktree(base, 'api', 'pix');
    const web = await repoWithWorktree(base, 'web', 'pix');
    await sh(web.repo, 'branch', 'feat-pix');
    const title = TaskTabTitle.create('Pix');
    if (!title.ok) {
      throw title.error;
    }
    const checkouts = [api, web].map((item, index) => ({ repositoryPath: index === 0 ? 'api' : 'web', directory: item.worktree, branchName: 'pix', baseBranch: 'main' }));
    const tab = TaskTab.create({ id: 't', workspaceId: 'w', projectId: 'p', title: title.value, index: 1, workspaceDirectory: base, branchName: null, isRootTab: false, tmuxSessionName: 'bento_t', portOffset: 0, checkouts });
    const repo: TaskTabRepository = {
      findAll: async () => [tab],
      findByProject: async () => [tab],
      findById: async () => tab,
      save: async () => undefined,
      saveMany: async () => undefined,
      delete: async () => undefined
    };

    await expect(new RenameTaskUseCase(repo, new GitCliBranchRenameAdapter(testGit)).execute({ tabId: 't', title: 'feat-pix' })).rejects.toThrow(/web: Já existe/);

    expect(await sh(api.worktree, 'branch', '--show-current')).toBe('pix');
    expect(await sh(web.worktree, 'branch', '--show-current')).toBe('pix');
    expect(tab.checkouts.map((item) => item.branchName)).toEqual(['pix', 'pix']);
  });
});
