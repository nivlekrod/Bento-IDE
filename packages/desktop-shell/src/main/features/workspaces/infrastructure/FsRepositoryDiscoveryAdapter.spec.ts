import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit } from '@bento/test-support';
import { FsRepositoryDiscoveryAdapter } from './FsRepositoryDiscoveryAdapter';

const run = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

async function git(cwd: string, ...args: string[]): Promise<void> {
  await run(GIT_BINARY, ['-C', cwd, '-c', 'user.email=t@t.t', '-c', 'user.name=t', ...args]);
}

async function makeRepo(dir: string, branch: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await git(dir, 'init', '-b', branch);
  await fs.writeFile(path.join(dir, 'a.txt'), '1');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-m', 'init');
}

async function tempRoot(): Promise<string> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bento-disc-')));
  tempDirs.push(root);
  return root;
}

describe('FsRepositoryDiscoveryAdapter', () => {
  it('pasta mãe: acha filhos em qualquer nível e ignora worktree, pasta gerada e repositório interno', async () => {
    const root = await tempRoot();
    await makeRepo(path.join(root, 'backend'), 'develop');
    await makeRepo(path.join(root, 'frontend'), 'main');
    await makeRepo(path.join(root, 'projetos', 'mobile'), 'main');
    await makeRepo(path.join(root, 'backend', 'libs', 'interno'), 'main');
    await makeRepo(path.join(root, 'node_modules', 'pacote'), 'main');
    await fs.mkdir(path.join(root, 'docs'));
    await git(path.join(root, 'frontend'), 'worktree', 'add', '-b', 'tarefa', path.join(root, 'wt-tarefa-fe'));

    const result = await new FsRepositoryDiscoveryAdapter(testGit).discover(root);

    expect(result.insideRepository).toBe(false);
    expect(result.truncated).toBe(false);
    expect(result.repositories).toEqual([
      { relativePath: 'backend', name: 'backend', currentBranch: 'develop' },
      { relativePath: 'frontend', name: 'frontend', currentBranch: 'main' },
      { relativePath: 'projetos/mobile', name: 'mobile', currentBranch: 'main' }
    ]);
  });

  it('pasta que já é repositório: modo de sempre, sem varrer', async () => {
    const root = await tempRoot();
    await makeRepo(root, 'main');
    await makeRepo(path.join(root, 'filho'), 'main');

    const result = await new FsRepositoryDiscoveryAdapter(testGit).discover(root);

    expect(result.insideRepository).toBe(true);
    expect(result.repositories).toEqual([
      { relativePath: '.', name: path.basename(root), currentBranch: 'main' }
    ]);
  });

  it('worktree cujo repositório principal está fora da pasta entra como repositório', async () => {
    const outside = await tempRoot();
    const root = await tempRoot();
    await makeRepo(path.join(outside, 'api'), 'main');
    await git(path.join(outside, 'api'), 'worktree', 'add', '-b', 'x', path.join(root, 'api-x'));

    const result = await new FsRepositoryDiscoveryAdapter(testGit).discover(root);

    expect(result.repositories).toEqual([{ relativePath: 'api-x', name: 'api-x', currentBranch: 'x' }]);
  });

  it('não segue link simbólico e pasta inexistente ou sem Git devolve vazio', async () => {
    const outside = await tempRoot();
    const root = await tempRoot();
    await makeRepo(path.join(outside, 'api'), 'main');
    await fs.symlink(path.join(outside, 'api'), path.join(root, 'link-api'), 'junction');
    const adapter = new FsRepositoryDiscoveryAdapter(testGit);

    expect((await adapter.discover(root)).repositories).toEqual([]);
    expect(await adapter.discover(path.join(root, 'nao-existe'))).toEqual({
      insideRepository: false,
      repositories: [],
      truncated: false
    });
  });
});
