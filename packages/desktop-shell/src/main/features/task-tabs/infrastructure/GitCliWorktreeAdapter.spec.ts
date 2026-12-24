import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit, testSharedFiles, testWorktreeRemover } from '@bento/test-support';
import { GitCliWorktreeAdapter } from './GitCliWorktreeAdapter';

const run = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  );
});

describe('GitCliWorktreeAdapter (Segurança de Remoção)', () => {
  it('nunca apaga uma pasta real fora do diretório gerenciado de worktrees', async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-wt-safety-'));
    tempDirs.push(tempRoot);
    const worktreesRoot = path.join(tempRoot, 'managed-worktrees');
    const userProjectDir = path.join(tempRoot, 'real-project');
    await fs.mkdir(userProjectDir, { recursive: true });
    await fs.writeFile(path.join(userProjectDir, 'keep.txt'), 'safe', 'utf-8');

    const adapter = new GitCliWorktreeAdapter(worktreesRoot, testGit, testWorktreeRemover, testSharedFiles);
    await adapter.remove(userProjectDir, null);

    const preserved = await fs.readFile(path.join(userProjectDir, 'keep.txt'), 'utf-8');
    expect(preserved).toBe('safe');
  });
});

async function git(cwd: string, ...args: string[]): Promise<void> {
  await run(GIT_BINARY, ['-C', cwd, '-c', 'user.email=t@t.t', '-c', 'user.name=t', ...args]);
}

async function commitAll(cwd: string, message: string): Promise<void> {
  await git(cwd, 'add', '-A');
  await git(cwd, 'commit', '-m', message);
}

interface Fixture {
  readonly repo: string;
  readonly adapter: GitCliWorktreeAdapter;
  readonly root: string;
}

/** main (lock "v1") + dev (arquivo extra e, opcionalmente, lock "v2"); node_modules só na raiz. */
async function buildFixture(devChangesLock: boolean): Promise<Fixture> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-wt-base-'));
  tempDirs.push(root);
  const repo = path.join(root, 'repo');
  await fs.mkdir(repo);
  await git(repo, 'init', '-b', 'main');
  await fs.writeFile(path.join(repo, 'package-lock.json'), 'v1');
  await commitAll(repo, 'init');
  await git(repo, 'checkout', '-b', 'dev');
  await fs.writeFile(path.join(repo, 'so-no-dev.txt'), 'dev');
  if (devChangesLock) {
    await fs.writeFile(path.join(repo, 'package-lock.json'), 'v2');
  }
  await commitAll(repo, 'dev');
  await git(repo, 'checkout', 'main');
  await fs.mkdir(path.join(repo, 'node_modules'));
  await fs.writeFile(path.join(repo, 'node_modules', 'pkg.txt'), 'x');
  return { repo, root, adapter: new GitCliWorktreeAdapter(path.join(root, 'wts'), testGit, testWorktreeRemover, testSharedFiles) };
}

const request = (repo: string, baseBranch?: string) => ({
  projectRootPath: repo,
  projectSlug: 'p',
  tabSlug: `aba-${Math.random().toString(36).slice(2, 8)}`,
  isRootTab: false,
  ...(baseBranch ? { baseBranch } : {})
});

describe('GitCliWorktreeAdapter (worktree a partir de branch principal)', () => {
  it('cria a worktree a partir da branch escolhida; sem base usa HEAD como antes', async () => {
    const { repo, adapter } = await buildFixture(false);

    const fromDev = await adapter.provision(request(repo, 'dev'));
    const fromHead = await adapter.provision(request(repo));

    await expect(fs.stat(path.join(fromDev.workspaceDirectory, 'so-no-dev.txt'))).resolves.toBeTruthy();
    await expect(fs.stat(path.join(fromHead.workspaceDirectory, 'so-no-dev.txt'))).rejects.toThrow();
    expect(fromDev.branchName).toMatch(/^bento\//);
  });

  it('branch base removida falha com mensagem clara e não cria pasta', async () => {
    const { repo, adapter, root } = await buildFixture(false);
    await expect(adapter.provision(request(repo, 'sumiu'))).rejects.toThrow(/Base "sumiu" não encontrada/);
    const created = await fs.readdir(path.join(root, 'wts', 'p')).catch(() => []);
    expect(created).toEqual([]);
  });

  it('usa branch que só existe no remoto', async () => {
    const { repo, root, adapter } = await buildFixture(false);
    await git(repo, 'branch', 'homolog', 'dev');
    const clone = path.join(root, 'clone');
    await run(GIT_BINARY, ['clone', repo, clone]);

    const result = await adapter.provision(request(clone, 'homolog'));
    await expect(fs.stat(path.join(result.workspaceDirectory, 'so-no-dev.txt'))).resolves.toBeTruthy();
  });

  it('compartilha node_modules por symlink quando o lockfile é idêntico', async () => {
    const { repo, adapter } = await buildFixture(false);
    const result = await adapter.provision(request(repo, 'main'));

    const linkPath = path.join(result.workspaceDirectory, 'node_modules');
    expect((await fs.lstat(linkPath)).isSymbolicLink()).toBe(true);
    expect(await fs.realpath(linkPath)).toBe(await fs.realpath(path.join(repo, 'node_modules')));
  });

  it('lockfile igual, só com outro fim de linha (autocrlf do Git for Windows), ainda compartilha', async () => {
    const { repo, adapter } = await buildFixture(false);
    await fs.writeFile(path.join(repo, 'package-lock.json'), '{\n  "lockfileVersion": 3\n}\n');
    await git(repo, 'commit', '-m', 'lock', '--', 'package-lock.json');
    await git(repo, 'config', 'core.autocrlf', 'true');
    const { workspaceDirectory } = await adapter.provision(request(repo, 'main'));
    expect(await fs.readFile(path.join(workspaceDirectory, 'package-lock.json'), 'utf-8')).toContain('\r\n');
    expect((await fs.lstat(path.join(workspaceDirectory, 'node_modules'))).isSymbolicLink()).toBe(true);
  });

  it('NÃO compartilha node_modules quando o lockfile da branch é diferente', async () => {
    const { repo, adapter } = await buildFixture(true);
    const result = await adapter.provision(request(repo, 'dev'));

    await expect(fs.lstat(path.join(result.workspaceDirectory, 'node_modules'))).rejects.toThrow();
  });
});

describe('GitCliWorktreeAdapter (pastas compartilhadas da raiz)', () => {
  it('liga pasta escolhida, não sobrescreve o que a branch tem e ignora caminhos inválidos', async () => {
    const { repo, adapter } = await buildFixture(false);
    await fs.mkdir(path.join(repo, 'docs-extra'), { recursive: true });
    await fs.writeFile(path.join(repo, 'docs-extra', 'a.md'), 'doc');

    const result = await adapter.provision({
      ...request(repo, 'main'),
      sharedPaths: ['docs-extra', 'package-lock.json', '../fora', '.git/config', 'nao-existe']
    });

    const link = path.join(result.workspaceDirectory, 'docs-extra');
    expect((await fs.lstat(link)).isSymbolicLink()).toBe(true);
    expect(await fs.readFile(path.join(link, 'a.md'), 'utf-8')).toBe('doc');
    expect((await fs.lstat(path.join(result.workspaceDirectory, 'package-lock.json'))).isSymbolicLink()).toBe(false);
    await expect(fs.stat(path.join(result.workspaceDirectory, '..', 'fora'))).rejects.toThrow();
    const status = (await run(GIT_BINARY, ['-C', result.workspaceDirectory, 'status', '--porcelain'])).stdout;
    expect(status.trim()).toBe('');
  });

  it('skills e commands do Claude vão sempre, inclusive quando a pasta já existe parcialmente versionada', async () => {
    const { repo, adapter } = await buildFixture(false);
    // como no boss: .claude/skills tem 2 arquivos versionados, o resto fica fora do git
    await fs.mkdir(path.join(repo, '.claude', 'skills', 'fluxo-desenvolvimento'), { recursive: true });
    await fs.writeFile(path.join(repo, '.claude', 'skills', 'README.md'), 'versionado');
    await fs.writeFile(path.join(repo, '.claude', 'skills', 'fluxo-desenvolvimento', 'SKILL.md'), 'skill');
    await fs.mkdir(path.join(repo, '.claude', 'commands'), { recursive: true });
    await fs.writeFile(path.join(repo, '.claude', 'commands', 'deploy.md'), 'cmd');
    await git(repo, 'add', '-f', '.claude/skills/README.md');
    await git(repo, 'commit', '-m', 'skills versionadas');
    await fs.writeFile(path.join(repo, '.git', 'info', 'exclude'), '.claude/skills/\n.claude/commands/\n', { flag: 'a' });

    const result = await adapter.provision(request(repo, 'main'));
    const wt = result.workspaceDirectory;

    expect(await fs.readFile(path.join(wt, '.claude/skills/fluxo-desenvolvimento/SKILL.md'), 'utf-8')).toBe('skill');
    expect(await fs.readFile(path.join(wt, '.claude/skills/README.md'), 'utf-8')).toBe('versionado');
    expect((await fs.lstat(path.join(wt, '.claude/skills/README.md'))).isSymbolicLink()).toBe(false);
    expect(await fs.readFile(path.join(wt, '.claude/commands/deploy.md'), 'utf-8')).toBe('cmd');
    const status = (await run(GIT_BINARY, ['-C', wt, 'status', '--porcelain'])).stdout;
    expect(status.trim()).toBe('');
  });

  it('unlinkSharedPaths tira só os links da raiz de todas as worktrees e nunca apaga arquivo real', async () => {
    const { repo, adapter } = await buildFixture(false);
    await fs.mkdir(path.join(repo, 'docs-extra'), { recursive: true });
    await fs.writeFile(path.join(repo, 'docs-extra', 'a.md'), 'doc');
    const a = await adapter.provision({ ...request(repo, 'main'), sharedPaths: ['docs-extra'] });
    const b = await adapter.provision({ ...request(repo, 'main'), sharedPaths: ['docs-extra'] });
    await fs.writeFile(path.join(repo, 'package-lock.json'), 'v1'); // arquivo real versionado

    const removed = await adapter.unlinkSharedPaths(
      repo,
      [a.workspaceDirectory, b.workspaceDirectory],
      ['docs-extra', 'package-lock.json']
    );

    expect(removed).toBe(2);
    await expect(fs.lstat(path.join(a.workspaceDirectory, 'docs-extra'))).rejects.toThrow();
    await expect(fs.lstat(path.join(b.workspaceDirectory, 'docs-extra'))).rejects.toThrow();
    expect(await fs.readFile(path.join(repo, 'docs-extra', 'a.md'), 'utf-8')).toBe('doc');
    expect(await fs.readFile(path.join(a.workspaceDirectory, 'package-lock.json'), 'utf-8')).toBe('v1');
  });
});

describe('GitCliWorktreeAdapter (arquivos compartilhados da raiz)', () => {
  it('é o mesmo da raiz, fora do git; desligar não apaga o original', async () => {
    const { repo, adapter } = await buildFixture(false);
    await fs.writeFile(path.join(repo, 'opções.local.json'), 'raiz');
    const result = await adapter.provision({ ...request(repo, 'main'), sharedPaths: ['opções.local.json'] });
    const shared = path.join(result.workspaceDirectory, 'opções.local.json');

    expect(result.notices).toBeUndefined();
    await fs.writeFile(shared, 'mudou na worktree');
    expect(await fs.readFile(path.join(repo, 'opções.local.json'), 'utf-8')).toBe('mudou na worktree');
    expect((await run(GIT_BINARY, ['-C', result.workspaceDirectory, 'status', '--porcelain'])).stdout.trim()).toBe('');

    expect(await adapter.unlinkSharedPaths(repo, [result.workspaceDirectory, repo], ['opções.local.json'])).toBe(1);
    await expect(fs.lstat(shared)).rejects.toThrow('ENOENT');
    expect(await fs.readFile(path.join(repo, 'opções.local.json'), 'utf-8')).toBe('mudou na worktree');
  });

  it('remover a worktree com arquivo compartilhado deixa o da raiz inteiro', async () => {
    const { repo, adapter } = await buildFixture(false);
    await fs.writeFile(path.join(repo, 'segredo.local'), 'raiz');
    const result = await adapter.provision({ ...request(repo, 'main'), sharedPaths: ['segredo.local'] });
    await adapter.remove(result.workspaceDirectory, result.branchName);
    await expect(fs.lstat(result.workspaceDirectory)).rejects.toThrow('ENOENT');
    expect(await fs.readFile(path.join(repo, 'segredo.local'), 'utf-8')).toBe('raiz');
  });

  it('quando só dá para copiar, avisa qual arquivo ficou independente', async () => {
    const { repo, root } = await buildFixture(false);
    const copyOnly = { share: async (source: string, dest: string) => fs.copyFile(source, dest).then(() => 'copied' as const), isShared: async () => false };
    const adapter = new GitCliWorktreeAdapter(path.join(root, 'outro-disco'), testGit, testWorktreeRemover, copyOnly);
    await fs.writeFile(path.join(repo, 'a.local'), 'raiz');
    const result = await adapter.provision({ ...request(repo, 'main'), sharedPaths: ['a.local'] });
    expect(result.notices).toEqual([expect.stringMatching(/a\.local.*cópia/)]);
    expect((await run(GIT_BINARY, ['-C', result.workspaceDirectory, 'status', '--porcelain'])).stdout.trim()).toBe('');
  });
});

describe('GitCliWorktreeAdapter (falha depois de criar a worktree)', () => {
  it('desfaz worktree e branch e repassa o erro', async () => {
    const { repo, adapter, root } = await buildFixture(false);
    // Arquivo no lugar de `.git/info`: o git o ignora e o Bento falha ao escrever nele, com a worktree já criada.
    const info = path.join(repo, '.git', 'info');
    await fs.rm(info, { recursive: true, maxRetries: 10, retryDelay: 100 });
    await fs.writeFile(info, '');
    const req = request(repo);

    await expect(adapter.provision(req)).rejects.toThrow('EEXIST');

    await expect(fs.lstat(path.join(root, 'wts', 'p', req.tabSlug))).rejects.toThrow();
    const branches = await run(GIT_BINARY, ['-C', repo, 'branch', '--list', `bento/${req.tabSlug}`]);
    expect(branches.stdout.trim()).toBe('');
  });
});
