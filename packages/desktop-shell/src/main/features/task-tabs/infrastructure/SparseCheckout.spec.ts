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

const execGit = promisify(execFile);
const made: string[] = [];
afterEach(async () => {
  await Promise.all(made.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

async function gitIn(cwd: string, args: ReadonlyArray<string>): Promise<string> {
  const { stdout } = await execGit(GIT_BINARY, ['-C', cwd, '-c', 'user.email=s@s.s', '-c', 'user.name=s', ...args]);
  return stdout;
}

const HEAVY_BYTES = 300_000;

/** Repositório com uma pasta pesada (`app/libs`, 2 arquivos) e o resto leve. */
async function heavyRepository(dir: string): Promise<void> {
  await fs.mkdir(path.join(dir, 'app', 'libs', 'arm64'), { recursive: true });
  await fs.mkdir(path.join(dir, 'src'), { recursive: true });
  await fs.writeFile(path.join(dir, 'app', 'libs', 'arm64', 'motor.so'), Buffer.alloc(HEAVY_BYTES - 1000, 7));
  await fs.writeFile(path.join(dir, 'app', 'libs', 'leia.txt'), Buffer.alloc(1000, 1));
  await fs.writeFile(path.join(dir, 'app', 'build.gradle'), 'android {}');
  await fs.writeFile(path.join(dir, 'src', 'main.ts'), 'export {};');
  await gitIn(dir, ['init', '-q', '-b', 'main']);
  await gitIn(dir, ['add', '-A']);
  await gitIn(dir, ['commit', '-q', '-m', 'init']);
}

async function setup(): Promise<{ readonly base: string; readonly adapter: GitTabWorktreeAdapter }> {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bento-sparse-')));
  made.push(base);
  const worktrees = new GitCliWorktreeAdapter(path.join(base, 'gerenciadas'), testGit, testWorktreeRemover, testSharedFiles);
  return { base, adapter: new GitTabWorktreeAdapter(worktrees, new GitCliEnvironmentAdapter(worktrees, testGit, testSharedFiles), testGit, testSharedFiles) };
}

const exists = (target: string) => fs.lstat(target).then(() => true, () => false);

describe('Sparse checkout da create_worktree (git real)', () => {
  it('a worktree não baixa a pasta, diz o tamanho, fica limpa e a raiz continua completa', async () => {
    const { base, adapter } = await setup();
    const root = path.join(base, 'drone');
    await fs.mkdir(root);
    await heavyRepository(root);

    const created = await adapter.create({ projectRootPath: root, task: 'leve', branchName: 'leve', skipFolders: ['app/libs'] });

    const dir = created.directory;
    expect(created.skipped).toEqual([{ path: 'app/libs', bytes: HEAVY_BYTES }]);
    expect(await exists(path.join(dir, 'app', 'libs'))).toBe(false);
    expect(await fs.readFile(path.join(dir, 'app', 'build.gradle'), 'utf8')).toBe('android {}');
    expect(await gitIn(dir, ['status', '--porcelain'])).toBe('');
    expect((await gitIn(dir, ['branch', '--show-current'])).trim()).toBe('leve');
    // Só a worktree é sparse: a raiz segue com tudo e sem sparse checkout.
    expect(await exists(path.join(root, 'app', 'libs', 'arm64', 'motor.so'))).toBe(true);
    await expect(gitIn(root, ['sparse-checkout', 'list'])).rejects.toThrow();
    expect(await gitIn(root, ['status', '--porcelain'])).toBe('');

    // Sem a opção (padrão), a worktree vem completa.
    const full = await adapter.create({ projectRootPath: root, task: 'cheia', branchName: 'cheia' });
    expect(full.skipped).toBeUndefined();
    expect(await exists(path.join(full.directory, 'app', 'libs', 'leia.txt'))).toBe(true);

    // `git sparse-checkout disable` traz a pasta de volta.
    await gitIn(dir, ['sparse-checkout', 'disable']);
    expect((await fs.stat(path.join(dir, 'app', 'libs', 'arm64', 'motor.so'))).size).toBe(HEAVY_BYTES - 1000);
    expect(await gitIn(dir, ['status', '--porcelain'])).toBe('');
  });

  it('pasta que não existe (ou é arquivo) falha antes de criar qualquer coisa', async () => {
    const { base, adapter } = await setup();
    const root = path.join(base, 'drone');
    await fs.mkdir(root);
    await heavyRepository(root);
    await expect(adapter.create({ projectRootPath: root, task: 'x', branchName: 'x', skipFolders: ['app/nada'] })).rejects.toThrow('não existe');
    await expect(adapter.create({ projectRootPath: root, task: 'y', branchName: 'y', skipFolders: ['app/build.gradle'] })).rejects.toThrow('não existe');
    expect(await exists(path.join(root, 'worktrees', 'x'))).toBe(false);
    expect(await gitIn(root, ['branch', '--list', 'x', 'y'])).toBe('');
  });

  it('pasta mãe: cada repositório só deixa de fora a pasta dele, e o tamanho vem com o repositório na frente', async () => {
    const { base, adapter } = await setup();
    const mother = path.join(base, 'mae');
    for (const name of ['drone', 'web']) {
      await fs.mkdir(path.join(mother, name), { recursive: true });
      await heavyRepository(path.join(mother, name));
    }
    const created = await adapter.create({
      projectRootPath: mother,
      task: 'voo',
      branchName: 'voo',
      repositories: [{ repositoryPath: 'drone', skipFolders: ['app/libs'] }, { repositoryPath: 'web' }]
    });
    expect(created.skipped).toEqual([{ path: 'drone/app/libs', bytes: HEAVY_BYTES }]);
    expect(await exists(path.join(created.directory, 'drone', 'app', 'libs'))).toBe(false);
    expect(await exists(path.join(created.directory, 'web', 'app', 'libs', 'leia.txt'))).toBe(true);
  });
});
