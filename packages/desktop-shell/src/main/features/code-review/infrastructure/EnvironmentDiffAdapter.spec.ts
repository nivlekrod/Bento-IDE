import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit } from '@bento/test-support';
import { ENVIRONMENT_MARKER } from '../../../shared/environmentDirectory';
import { EnvironmentDiffAdapter } from './EnvironmentDiffAdapter';
import { GitWorktreeDiffAdapter } from './GitWorktreeDiffAdapter';

const run = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

async function git(cwd: string, ...args: string[]): Promise<void> {
  await run(GIT_BINARY, ['-C', cwd, '-c', 'user.email=t@t.t', '-c', 'user.name=t', ...args]);
}

/** Pasta mãe com backend e projetos/frontend, e um ambiente com uma worktree de cada. */
async function buildEnvironment(): Promise<{ parent: string; environment: string }> {
  const parent = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bento-env-diff-')));
  tempDirs.push(parent);
  const environment = path.join(parent, 'worktrees', 'ant-1');
  await fs.mkdir(environment, { recursive: true });
  await fs.writeFile(path.join(environment, ENVIRONMENT_MARKER), '{}');
  for (const repo of ['backend', 'projetos/frontend']) {
    const dir = path.join(parent, repo);
    await fs.mkdir(dir, { recursive: true });
    await git(dir, 'init', '-b', 'main');
    await fs.writeFile(path.join(dir, 'a.ts'), 'const a = 1;\n');
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-m', 'init');
    await git(dir, 'worktree', 'add', '-b', 'bento/ant-1', path.join(environment, repo));
  }
  await fs.symlink(path.join(parent, 'backend'), path.join(environment, 'link-qualquer'), 'junction');
  return { parent, environment };
}

describe('EnvironmentDiffAdapter', () => {
  it('junta as mudanças das worktrees com o caminho do repositório e rejeita no repositório certo', async () => {
    const { environment } = await buildEnvironment();
    const adapter = new EnvironmentDiffAdapter(new GitWorktreeDiffAdapter(testGit));
    await fs.writeFile(path.join(environment, 'backend', 'a.ts'), 'const a = 2;\n');
    await fs.writeFile(path.join(environment, 'projetos', 'frontend', 'novo.ts'), 'x\n');

    const files = await adapter.listChangedFiles(environment);
    expect(files.map((item) => item.relativePath).sort()).toEqual(['backend/a.ts', 'projetos/frontend/novo.ts']);
    expect((await adapter.getFileChange(environment, 'backend/a.ts'))?.afterContent).toBe('const a = 2;\n');
    expect(await adapter.currentBranch(environment)).toBe('bento/ant-1');

    await adapter.rejectFile(environment, 'backend/a.ts');
    expect(await fs.readFile(path.join(environment, 'backend', 'a.ts'), 'utf-8')).toBe('const a = 1;\n');
    expect((await adapter.listChangedFiles(environment)).map((item) => item.relativePath)).toEqual(['projetos/frontend/novo.ts']);
  });

  it('fora de ambiente repassa para o adaptador de sempre', async () => {
    const { parent } = await buildEnvironment();
    const adapter = new EnvironmentDiffAdapter(new GitWorktreeDiffAdapter(testGit));
    const backend = path.join(parent, 'backend');
    await fs.writeFile(path.join(backend, 'a.ts'), 'const a = 3;\n');
    expect((await adapter.listChangedFiles(backend)).map((item) => item.relativePath)).toEqual(['a.ts']);
    expect(await adapter.currentBranch(backend)).toBe('main');
  });
});
