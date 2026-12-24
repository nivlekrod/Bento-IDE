import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit } from '@bento/test-support';
import { GitExistingWorktreeFinder, parseWorktreeList } from './GitExistingWorktreeFinder';

describe('GitExistingWorktreeFinder', () => {
  let root: string;
  let repo: string;
  const git = (cwd: string, ...args: string[]) => execFileSync(GIT_BINARY, ['-C', cwd, ...args], { stdio: 'pipe' });

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-adopt-'));
    repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
    git(repo, 'worktree', 'add', '-q', '-b', 'fix/login', path.join(root, 'wt-login'));
    fs.mkdirSync(path.join(root, 'solta'));
  });

  afterAll(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it('acha a worktree do projeto com a branch; raiz e pasta qualquer não contam', async () => {
    const finder = new GitExistingWorktreeFinder(testGit);
    expect(await finder.find(repo, path.join(root, 'wt-login'))).toEqual({ directory: expect.stringMatching(/wt-login$/), branchName: 'fix/login' });
    expect(await finder.find(repo, repo)).toBeNull();
    expect(await finder.find(repo, path.join(root, 'solta'))).toBeNull();
    expect(await finder.find(repo, path.join(root, 'nao-existe'))).toBeNull();
  });

  it('HEAD destacado vira branch null', () => {
    expect(parseWorktreeList('worktree /r\nHEAD a\nbranch refs/heads/main\n\nworktree /w\nHEAD b\ndetached\n')).toEqual([
      { directory: '/r', branchName: 'main' },
      { directory: '/w', branchName: null }
    ]);
  });
});
