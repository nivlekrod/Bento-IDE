import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit, testSharedFiles, testWorktreeRemover } from '@bento/test-support';
import { GitCliEnvironmentAdapter } from './GitCliEnvironmentAdapter';
import { GitCliWorktreeAdapter } from './GitCliWorktreeAdapter';
import { GitTabWorktreeAdapter } from './GitTabWorktreeAdapter';

const run = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run(GIT_BINARY, ['-C', cwd, '-c', 'user.email=t@t.t', '-c', 'user.name=t', ...args]);
  return stdout;
}

/** Repositório com commit, `.env`, skills do Claude e uma pasta compartilhada fora do git. */
async function repository(dir: string): Promise<void> {
  await fs.mkdir(path.join(dir, '.claude', 'skills', 'deploy'), { recursive: true });
  await fs.writeFile(path.join(dir, '.claude', 'skills', 'deploy', 'SKILL.md'), 'skill');
  await fs.mkdir(path.join(dir, 'dados'));
  await fs.writeFile(path.join(dir, '.env'), 'TOKEN=1');
  await fs.writeFile(path.join(dir, '.gitignore'), '.env\n.claude/\ndados/\n');
  await fs.writeFile(path.join(dir, 'app.ts'), 'export {};');
  await git(dir, 'init', '-q', '-b', 'main');
  await git(dir, 'add', '-A');
  await git(dir, 'commit', '-q', '-m', 'init');
}

async function fixture() {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bento-tab-wt-')));
  tempDirs.push(base);
  const worktrees = new GitCliWorktreeAdapter(path.join(base, 'gerenciadas'), testGit, testWorktreeRemover, testSharedFiles);
  const adapter = new GitTabWorktreeAdapter(worktrees, new GitCliEnvironmentAdapter(worktrees, testGit, testSharedFiles), testGit, testSharedFiles);
  return { base, adapter, worktrees };
}

describe('GitTabWorktreeAdapter (create_worktree, git real)', () => {
  it('repositório único: worktrees/<tarefa> com a branch nova, links e .env, fora do git do projeto', async () => {
    const { base, adapter } = await fixture();
    const root = path.join(base, 'loja');
    await fs.mkdir(root);
    await repository(root);

    const created = await adapter.create({ projectRootPath: root, task: 'Feat Login', branchName: 'feat/login', baseBranch: 'main', sharedPaths: ['dados'] });

    const directory = path.join(root, 'worktrees', 'feat-login');
    expect(created).toEqual({ directory, checkouts: [{ repositoryPath: '.', directory, branchName: 'feat/login', baseBranch: 'main' }] });
    expect((await git(directory, 'branch', '--show-current')).trim()).toBe('feat/login');
    expect(await fs.readFile(path.join(directory, '.claude', 'skills', 'deploy', 'SKILL.md'), 'utf8')).toBe('skill');
    expect((await fs.lstat(path.join(directory, 'dados'))).isSymbolicLink()).toBe(true);
    expect(await fs.readFile(path.join(directory, '.env'), 'utf8')).toBe('TOKEN=1');
    expect(await git(root, 'status', '--porcelain')).toBe('');
    expect(await git(directory, 'status', '--porcelain')).toBe('');

    // Branch que já existe e pasta já usada são recusadas sem mexer em nada.
    await expect(adapter.create({ projectRootPath: root, task: 'outra', branchName: 'feat/login' })).rejects.toThrow('já existe');
    await expect(adapter.create({ projectRootPath: root, task: 'feat-login', branchName: 'feat/novo' })).rejects.toThrow('worktrees/feat-login');
    await expect(adapter.create({ projectRootPath: root, task: 'x', branchName: 'ruim..nome' })).rejects.toThrow('inválido');

    await adapter.discard(created);
    await expect(fs.lstat(directory)).rejects.toThrow();
    expect(await git(root, 'branch', '--list', 'feat/login')).toBe('');
  });

  it('pasta mãe: uma worktree por repositório, em paralelo; repositório errado desfaz tudo', async () => {
    const { base, adapter } = await fixture();
    const mother = path.join(base, 'mae');
    for (const name of ['api', 'web']) {
      await fs.mkdir(path.join(mother, name), { recursive: true });
      await repository(path.join(mother, name));
    }

    const created = await adapter.create({ projectRootPath: mother, task: 'pix', branchName: 'feat/pix', repositories: [{ repositoryPath: 'api' }, { repositoryPath: 'web', baseBranch: 'main' }] });
    expect(created.directory).toBe(path.join(mother, 'worktrees', 'pix'));
    expect(created.checkouts.map((item) => [item.repositoryPath, item.branchName])).toEqual([['api', 'feat/pix'], ['web', 'feat/pix']]);
    expect((await git(path.join(mother, 'worktrees', 'pix', 'web'), 'branch', '--show-current')).trim()).toBe('feat/pix');

    await expect(
      adapter.create({ projectRootPath: mother, task: 'quebra', branchName: 'feat/quebra', repositories: [{ repositoryPath: 'api' }, { repositoryPath: 'nao-existe' }] })
    ).rejects.toThrow('não é um repositório');
    await expect(fs.lstat(path.join(mother, 'worktrees', 'quebra'))).rejects.toThrow();
    expect(await git(path.join(mother, 'api'), 'branch', '--list', 'feat/quebra')).toBe('');
  });

  it('pasta sem git e sem repositórios: pede os repositórios em vez de criar algo', async () => {
    const { base, adapter } = await fixture();
    await expect(adapter.create({ projectRootPath: base, task: 'x', branchName: 'x' })).rejects.toThrow('repositories');
  });

  it('remove só apaga worktrees/<tarefa> do próprio repositório, nunca a pasta principal', async () => {
    const { base, adapter, worktrees } = await fixture();
    const root = path.join(base, 'loja');
    await fs.mkdir(root);
    await repository(root);
    await worktrees.remove(root, 'main');
    expect(await fs.readFile(path.join(root, 'app.ts'), 'utf8')).toBe('export {};');
    const created = await adapter.create({ projectRootPath: root, task: 'rm', branchName: 'rm' });
    await worktrees.remove(created.directory, 'rm');
    await expect(fs.lstat(created.directory)).rejects.toThrow();
  });
});
