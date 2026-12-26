import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit, testSharedFiles, testWorktreeRemover } from '@bento/test-support';
import { type GitRunner } from '../../../shared/gitRunner';
import { resolveBaseStartPoint } from './baseStartPoint';
import { GitCliWorktreeAdapter } from './GitCliWorktreeAdapter';

const run = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

/** Servidor que responde, sem o prazo do `fetch`: em máquina cheia o git local passa dos 8 s, e o aviso de servidor fora viria junto. */
const patientGit: GitRunner = (cwd, args, options) => testGit(cwd, args, { ...options, timeout: 0 });

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run(GIT_BINARY, ['-C', cwd, '-c', 'user.email=t@t.t', '-c', 'user.name=t', ...args]);
  return stdout.trim();
}

/** Servidor (bare) com `main`; o clone do projeto; depois a `desenvolvimento` nasce só no servidor. */
async function fixture(): Promise<{ readonly root: string; readonly server: string; readonly project: string }> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-base-'));
  tempDirs.push(root);
  const server = path.join(root, 'servidor.git');
  const seed = path.join(root, 'semente');
  const project = path.join(root, 'projeto');
  await run(GIT_BINARY, ['init', '--bare', '-b', 'main', server]);
  await run(GIT_BINARY, ['clone', '--quiet', server, seed]);
  await fs.writeFile(path.join(seed, 'a.txt'), 'a');
  await git(seed, 'add', '-A');
  await git(seed, 'commit', '-m', 'init');
  await git(seed, 'push', '--quiet', 'origin', 'HEAD:main');
  await run(GIT_BINARY, ['clone', '--quiet', server, project]);
  await git(seed, 'checkout', '-b', 'desenvolvimento');
  await fs.writeFile(path.join(seed, 'dev.txt'), 'dev');
  await git(seed, 'add', '-A');
  await git(seed, 'commit', '-m', 'dev');
  await git(seed, 'push', '--quiet', 'origin', 'desenvolvimento');
  return { root, server, project };
}

describe('resolveBaseStartPoint (base local ou do servidor, git real)', () => {
  it('branch local: usa a local, sem aviso', async () => {
    const { project } = await fixture();
    await expect(resolveBaseStartPoint(testGit, project, 'main')).resolves.toEqual({ ref: 'main' });
  });

  it('origin/<branch>: atualiza do servidor antes (a branch ainda nem tinha chegado ao clone)', async () => {
    const { project, server } = await fixture();
    const start = await resolveBaseStartPoint(patientGit, project, 'origin/desenvolvimento');
    expect(start).toEqual({ ref: 'origin/desenvolvimento' });
    expect(await git(project, 'rev-parse', 'origin/desenvolvimento')).toBe(await git(server, 'rev-parse', 'desenvolvimento'));
  });

  it('nome sem remoto que só existe no servidor: acha em origin', async () => {
    const { project } = await fixture();
    await expect(resolveBaseStartPoint(patientGit, project, 'desenvolvimento')).resolves.toEqual({ ref: 'origin/desenvolvimento' });
  });

  it('servidor fora do ar: segue com a cópia que já existe e avisa com o commit', async () => {
    const { project, root } = await fixture();
    await git(project, 'fetch', '--quiet', 'origin');
    await git(project, 'remote', 'set-url', 'origin', path.join(root, 'sumiu.git'));
    const start = await resolveBaseStartPoint(testGit, project, 'origin/desenvolvimento');
    expect(start.ref).toBe('origin/desenvolvimento');
    const commit = await git(project, 'log', '-1', '--format=%h', 'origin/desenvolvimento');
    expect(start.notice).toMatch(/sem atualizar: origin não respondeu/);
    expect(start.notice).toContain(commit);
  });

  it('o aviso chega ao resultado da worktree (notices)', async () => {
    const { project, root } = await fixture();
    await git(project, 'fetch', '--quiet', 'origin');
    await git(project, 'remote', 'set-url', 'origin', path.join(root, 'sumiu.git'));
    const adapter = new GitCliWorktreeAdapter(path.join(root, 'gerenciadas'), testGit, testWorktreeRemover, testSharedFiles);
    const result = await adapter.provision({
      projectRootPath: project,
      projectSlug: 'p',
      tabSlug: 'tarefa',
      isRootTab: false,
      branchName: 'feat/tarefa',
      baseBranch: 'origin/desenvolvimento'
    });
    expect(result.notices?.[0]).toMatch(/Base do servidor sem atualizar/);
    await expect(fs.readFile(path.join(result.workspaceDirectory, 'dev.txt'), 'utf8')).resolves.toBe('dev');
  });

  it('nome que não existe: diz onde procurou e as parecidas, nunca "não existe mais"', async () => {
    const { project } = await fixture();
    await git(project, 'fetch', '--quiet', 'origin');
    const message = await resolveBaseStartPoint(testGit, project, 'desenvolvimeto').then(
      () => '',
      (caught: unknown) => (caught instanceof Error ? caught.message : String(caught))
    );
    expect(message).toMatch(/Base "desenvolvimeto" não encontrada \(nem local nem em origin\)/);
    expect(message).toMatch(/Branches parecidas: .*origin\/desenvolvimento/);
    expect(message).not.toMatch(/não existe mais|Reconfigure/);
  });

  it('nome que parece opção do git é recusado antes de rodar qualquer comando', async () => {
    const { project } = await fixture();
    await expect(resolveBaseStartPoint(testGit, project, '--upload-pack=x')).rejects.toThrow(/Nome de base inválido/);
  });
});
