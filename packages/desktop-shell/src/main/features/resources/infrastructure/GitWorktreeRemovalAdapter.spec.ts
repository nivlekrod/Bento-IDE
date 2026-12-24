import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit, testSharedFiles, testWorktreeRemover } from '@bento/test-support';
import { ENVIRONMENT_MARKER } from '../../../shared/environmentDirectory';
import { GitWorktreeRemovalAdapter } from './GitWorktreeRemovalAdapter';

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-wt-remove-'));
const repo = path.join(base, 'repo');
const git = (cwd: string, ...args: string[]) => execFileSync(GIT_BINARY, ['-C', cwd, ...args], { encoding: 'utf8' });

fs.mkdirSync(repo);
git(repo, 'init', '-q', '-b', 'main');
git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');

function addWorktree(directory: string, branch: string): void {
  git(repo, 'worktree', 'add', '-q', '-b', branch, directory);
}

const branches = () => git(repo, 'branch', '--format=%(refname:short)').trim().split('\n');

describe('GitWorktreeRemovalAdapter (git de verdade)', () => {
  afterAll(() => fs.promises.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const adapter = new GitWorktreeRemovalAdapter(testGit, testWorktreeRemover, testSharedFiles);

  it('apaga worktree limpa e mantém a branch', async () => {
    const wt = path.join(base, 'limpa');
    addWorktree(wt, 'bento/limpa');
    await adapter.remove(wt, { force: false });
    expect(fs.existsSync(wt)).toBe(false);
    expect(branches()).toContain('bento/limpa');
  });

  it('worktree suja: sem force o git recusa; com force sai', async () => {
    const wt = path.join(base, 'suja');
    addWorktree(wt, 'bento/suja');
    fs.writeFileSync(path.join(wt, 'novo.txt'), 'x');
    await expect(adapter.remove(wt, { force: false })).rejects.toThrow('git:');
    expect(fs.existsSync(path.join(wt, 'novo.txt'))).toBe(true);
    await adapter.remove(wt, { force: true });
    expect(fs.existsSync(wt)).toBe(false);
  });

  it('nunca apaga o repositório principal nem pasta sem git', async () => {
    await expect(adapter.remove(repo, { force: true })).rejects.toThrow('repositório principal');
    const plain = path.join(base, 'solta');
    fs.mkdirSync(plain);
    await expect(adapter.remove(plain, { force: true })).rejects.toThrow('Não é uma worktree');
    expect(fs.existsSync(repo) && fs.existsSync(plain)).toBe(true);
  });

  it('repositório principal visto por um link também é recusado, com tudo no lugar', async () => {
    const linked = path.join(base, 'repo-por-link');
    fs.symlinkSync(repo, linked, 'junction');
    await expect(adapter.remove(linked, { force: true })).rejects.toThrow('repositório principal');
    expect(fs.existsSync(path.join(repo, '.git', 'HEAD'))).toBe(true);
  });

  it('pasta de ambiente: tira cada worktree e apaga a pasta que só tinha a marca', async () => {
    const env = path.join(base, 'worktrees', 'amb');
    fs.mkdirSync(env, { recursive: true });
    fs.writeFileSync(path.join(env, ENVIRONMENT_MARKER), '');
    addWorktree(path.join(env, 'api'), 'bento/amb-api');
    await adapter.remove(env, { force: false });
    expect(fs.existsSync(env)).toBe(false);
  });
});
