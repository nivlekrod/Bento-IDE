import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit, testWorktreeRemover } from '@bento/test-support';
import { ENVIRONMENT_MARKER } from '../../../shared/environmentDirectory';
import { GitCliEnvironmentAdapter } from './GitCliEnvironmentAdapter';
import { GitCliWorktreeAdapter } from './GitCliWorktreeAdapter';

const run = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run(GIT_BINARY, ['-C', cwd, '-c', 'user.email=t@t.t', '-c', 'user.name=t', ...args]);
  return stdout;
}

async function exists(target: string): Promise<boolean> {
  return fs.lstat(target).then(() => true, () => false);
}

async function newRepo(dir: string, extraBranch?: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await git(dir, 'init', '-b', 'main');
  await fs.writeFile(path.join(dir, 'README.md'), path.basename(dir));
  await git(dir, 'add', '-A');
  await git(dir, 'commit', '-m', 'init');
  if (extraBranch) {
    await git(dir, 'branch', extraBranch);
  }
}

/** Pasta mãe como a `flake/`: dois repositórios e uma worktree manual `wt-manual` do backend. */
async function buildParent() {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bento-env-')));
  tempDirs.push(temp);
  const parent = path.join(temp, 'flake');
  await newRepo(path.join(parent, 'backend'), 'develop');
  await newRepo(path.join(parent, 'projetos', 'frontend'));
  await git(path.join(parent, 'backend'), 'worktree', 'add', '-b', 'manual', path.join(parent, 'wt-manual'));
  const worktrees = new GitCliWorktreeAdapter(path.join(temp, 'gerenciadas'), testGit, testWorktreeRemover);
  return { parent, worktrees, environment: new GitCliEnvironmentAdapter(worktrees, testGit) };
}

describe('GitCliEnvironmentAdapter', () => {
  it('cria uma worktree por repositório em <pasta>/worktrees/<ambiente>/<repo> e o X tira tudo', async () => {
    const { parent, worktrees, environment } = await buildParent();
    const result = await environment.provision({
      projectRootPath: parent,
      environmentSlug: 'ant-1-abc',
      repositories: [{ repositoryPath: 'backend', baseBranch: 'develop' }, { repositoryPath: 'projetos/frontend' }]
    });
    const envDir = path.join(parent, 'worktrees', 'ant-1-abc');
    expect(result.environmentDirectory).toBe(envDir);
    expect(await exists(path.join(envDir, ENVIRONMENT_MARKER))).toBe(true);
    expect(result.checkouts.map((item) => [item.repositoryPath, item.directory, item.baseBranch])).toEqual([
      ['backend', path.join(envDir, 'backend'), 'develop'],
      ['projetos/frontend', path.join(envDir, 'projetos', 'frontend'), 'main']
    ]);
    expect((await git(path.join(envDir, 'backend'), 'branch', '--show-current')).trim()).toBe('bento/ant-1-abc');

    for (const checkout of result.checkouts) {
      await worktrees.remove(checkout.directory, checkout.branchName);
    }
    expect(await exists(envDir)).toBe(false);
    expect(await git(path.join(parent, 'backend'), 'branch', '--list', 'bento/*')).toBe('');
    expect(await exists(path.join(parent, 'wt-manual', 'README.md'))).toBe(true);
  });

  it('avisa só do repositório com commit que não está em outra branch', async () => {
    const { parent, environment } = await buildParent();
    const { checkouts } = await environment.provision({
      projectRootPath: parent,
      environmentSlug: 'ant-2-abc',
      repositories: [{ repositoryPath: 'backend' }, { repositoryPath: 'projetos/frontend' }]
    });
    expect(await environment.unsharedCommits(checkouts)).toEqual([]);
    const backend = checkouts[0]?.directory ?? '';
    await fs.writeFile(path.join(backend, 'novo.txt'), 'x');
    await git(backend, 'add', '-A');
    await git(backend, 'commit', '-m', 'só no ambiente');
    expect(await environment.unsharedCommits(checkouts)).toEqual(['backend']);
  });

  it('repositório inválido desfaz o que já tinha criado (tudo ou nada)', async () => {
    const { parent, environment } = await buildParent();
    const attempt = environment.provision({
      projectRootPath: parent,
      environmentSlug: 'ant-3-abc',
      repositories: [{ repositoryPath: 'backend' }, { repositoryPath: '../fora' }]
    });
    await expect(attempt).rejects.toThrow('não é um repositório');
    expect(await exists(path.join(parent, 'worktrees', 'ant-3-abc'))).toBe(false);
    expect(await git(path.join(parent, 'backend'), 'branch', '--list', 'bento/*')).toBe('');
  });

  it('remover fora de pasta marcada não toca nada (worktree manual wt-*)', async () => {
    const { parent, worktrees } = await buildParent();
    await worktrees.remove(path.join(parent, 'wt-manual'), 'manual');
    expect(await exists(path.join(parent, 'wt-manual', 'README.md'))).toBe(true);
    expect(await git(path.join(parent, 'backend'), 'branch', '--list', 'manual')).toContain('manual');
  });

  it('ambiente órfão: worktree limpa sai com a bento/...; com uma suja, a pasta fica', async () => {
    const { parent, environment } = await buildParent();
    const repositories = [{ repositoryPath: 'backend' }, { repositoryPath: 'projetos/frontend' }];
    const clean = await environment.provision({ projectRootPath: parent, environmentSlug: 'limpo', repositories });
    const dirty = await environment.provision({ projectRootPath: parent, environmentSlug: 'sujo', repositories });
    await fs.writeFile(path.join(dirty.checkouts[0]?.directory ?? '', 'rascunho.txt'), 'x');
    expect([...(await environment.listEnvironments(parent))].sort()).toEqual([clean.environmentDirectory, dirty.environmentDirectory]);

    expect(await environment.discard(clean.environmentDirectory)).toBe(true);
    expect(await exists(clean.environmentDirectory)).toBe(false);
    expect(await environment.discard(dirty.environmentDirectory)).toBe(false);
    expect(await exists(path.join(dirty.environmentDirectory, 'backend', 'rascunho.txt'))).toBe(true);
    expect(await exists(path.join(dirty.environmentDirectory, 'projetos', 'frontend'))).toBe(false);
    expect(await git(path.join(parent, 'backend'), 'branch', '--list', 'bento/limpo')).toBe('');
  });
});
