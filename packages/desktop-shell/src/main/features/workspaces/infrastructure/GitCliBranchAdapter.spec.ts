import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit } from '@bento/test-support';
import { GitCliBranchAdapter } from './GitCliBranchAdapter';

const run = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

async function git(cwd: string, ...args: string[]): Promise<void> {
  await run(GIT_BINARY, ['-C', cwd, '-c', 'user.email=t@t.t', '-c', 'user.name=t', ...args]);
}

describe('GitCliBranchAdapter', () => {
  it('lista locais, marca a atual e inclui branches só do remoto', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-br-'));
    tempDirs.push(root);
    const origin = path.join(root, 'origin');
    const clone = path.join(root, 'clone');
    await fs.mkdir(origin);
    await git(origin, 'init', '-b', 'main');
    await fs.writeFile(path.join(origin, 'a.txt'), '1');
    await git(origin, 'add', '.');
    await git(origin, 'commit', '-m', 'init');
    await git(origin, 'branch', 'homologacao');
    await run(GIT_BINARY, ['clone', origin, clone]);
    await git(clone, 'branch', 'dev');

    const branches = await new GitCliBranchAdapter(testGit).listBranches(clone);
    const byName = new Map(branches.map((b) => [b.name, b]));

    expect(byName.get('main')?.isCurrent).toBe(true);
    expect(byName.get('dev')?.isRemoteOnly).toBe(false);
    expect(byName.get('homologacao')?.isRemoteOnly).toBe(true);
    expect(byName.has('HEAD')).toBe(false);
    expect(branches.filter((b) => b.name === 'main')).toHaveLength(1);
  });

  it('pasta sem git ou sem commits devolve lista vazia', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-br-'));
    tempDirs.push(root);
    const adapter = new GitCliBranchAdapter(testGit);
    expect(await adapter.listBranches(root)).toEqual([]);
    await git(root, 'init', '-b', 'main');
    expect(await adapter.listBranches(root)).toEqual([]);
  });
});
