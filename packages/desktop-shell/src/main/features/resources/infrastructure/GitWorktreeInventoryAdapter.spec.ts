import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit } from '@bento/test-support';
import { ENVIRONMENT_MARKER } from '../../../shared/environmentDirectory';
import { GitWorktreeInventoryAdapter, parseWorktreePorcelain } from './GitWorktreeInventoryAdapter';

function git(cwd: string, ...args: string[]): void {
  execFileSync(GIT_BINARY, args, { cwd, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
}

describe('parseWorktreePorcelain', () => {
  it('lê pasta e branch; destacada fica sem branch', () => {
    const out = 'worktree /p\nHEAD abc\nbranch refs/heads/main\n\nworktree /w/x\nHEAD def\ndetached\n\n';
    expect(parseWorktreePorcelain(out)).toEqual([
      { directory: '/p', branchName: 'main' },
      { directory: '/w/x', branchName: null }
    ]);
  });
});

describe('GitWorktreeInventoryAdapter com git real', () => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento-inv-')));
  afterAll(() => fs.promises.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it('lista raiz e worktree git com branch e pendência', async () => {
    const root = path.join(base, 'repo');
    fs.mkdirSync(root);
    git(root, 'init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(root, 'a.txt'), 'a');
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'init');
    const tree = path.join(base, 'wt', 'fl-1');
    git(root, 'worktree', 'add', '-q', '-b', 'bento/fl-1', tree);
    fs.writeFileSync(path.join(tree, 'novo.txt'), 'x');

    const inventory = await new GitWorktreeInventoryAdapter(testGit).inventory(tree, [tree, path.join(base, 'sumiu')]);

    expect(inventory.projectRoot).toBe(root);
    expect(inventory.environments).toEqual([
      { directory: root, branchName: 'main', dirty: false, isRoot: true },
      { directory: tree, branchName: 'bento/fl-1', dirty: true, isRoot: false }
    ]);
  });

  it('projeto aberto por um link: a raiz continua raiz, cada pasta aparece uma vez e fica escrita como a aba', async () => {
    const root = path.join(base, 'real');
    fs.mkdirSync(root);
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'init');
    git(root, 'worktree', 'add', '-q', '-b', 'fl-3', path.join(root, 'worktrees', 'fl-3'));
    const linked = path.join(base, 'por-link');
    fs.symlinkSync(root, linked, 'junction');
    const tab = path.join(linked, 'worktrees', 'fl-3');

    const inventory = await new GitWorktreeInventoryAdapter(testGit).inventory(linked, [linked, tab]);

    expect(inventory.environments.map(({ directory, branchName, isRoot }) => ({ directory, branchName, isRoot }))).toEqual([
      { directory: linked, branchName: 'main', isRoot: true },
      { directory: tab, branchName: 'fl-3', isRoot: false }
    ]);
  });

  it('pasta com vários repositórios: ambientes marcados em worktrees/ entram, pendentes por qualquer repositório', async () => {
    const root = path.join(base, 'multi');
    const env = path.join(root, 'worktrees', 'fl-2');
    const repo = path.join(env, 'backend');
    fs.mkdirSync(path.join(root, 'worktrees', 'sem-marca'), { recursive: true });
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(env, ENVIRONMENT_MARKER), '{}');
    git(repo, 'init', '-q', '-b', 'fl-2');
    fs.writeFileSync(path.join(repo, 'x'), 'x');
    // `.git` de checkout de ambiente é arquivo; aqui basta um repositório com alteração pendente.
    fs.renameSync(path.join(repo, '.git'), path.join(base, 'backend.git'));
    fs.writeFileSync(path.join(repo, '.git'), `gitdir: ${path.join(base, 'backend.git')}\n`);

    const inventory = await new GitWorktreeInventoryAdapter(testGit).inventory(root, [root]);

    expect(inventory.environments).toEqual([
      { directory: root, branchName: null, dirty: false, isRoot: true },
      { directory: env, branchName: 'fl-2', dirty: true, isRoot: false }
    ]);
  });
});
