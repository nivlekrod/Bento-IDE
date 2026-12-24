import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolvePythonTerminalEnv } from './pythonTerminalEnv';

let base: string;
const SYSTEM = ['/usr/bin', '/bin'];
const joined = (...folders: string[]): string => folders.join(path.delimiter);
const ENV = { PATH: joined(...SYSTEM) };

async function touch(file: string, content = ''): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

async function makeVenv(dir: string, python = ['bin', 'python']): Promise<string> {
  await touch(path.join(dir, 'pyvenv.cfg'), 'home = /usr/bin\n');
  await touch(path.join(dir, ...python));
  return fs.realpath(dir);
}

/** Raiz com `.git` e uma worktree ligada a ela, como o `git worktree add` deixa. */
async function makeWorktree(): Promise<{ root: string; worktree: string }> {
  const root = path.join(base, 'root');
  const worktree = path.join(base, 'worktrees', 'feat');
  await fs.mkdir(path.join(root, '.git', 'worktrees', 'feat'), { recursive: true });
  await touch(path.join(worktree, '.git'), `gitdir: ${path.join(root, '.git', 'worktrees', 'feat')}\n`);
  await touch(path.join(root, 'pyproject.toml'));
  await touch(path.join(worktree, 'pyproject.toml'));
  return { root, worktree };
}

beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bento-pyenv-')));
});

afterEach(async () => {
  await fs.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('resolvePythonTerminalEnv', () => {
  it('ativa o .venv do projeto: venv/bin na frente do PATH e VIRTUAL_ENV', async () => {
    await touch(path.join(base, '.git', 'HEAD'));
    const venv = await makeVenv(path.join(base, '.venv'));
    const env = await resolvePythonTerminalEnv(base, ENV);
    expect(env).toEqual({ VIRTUAL_ENV: venv, PATH: joined(path.join(venv, 'bin'), ...SYSTEM) });
  });

  it('venv feito no Windows: a pasta é Scripts, e o PATH mantém o nome que já tinha', async () => {
    await touch(path.join(base, '.git', 'HEAD'));
    const venv = await makeVenv(path.join(base, '.venv'), ['Scripts', 'python.exe']);
    const env = await resolvePythonTerminalEnv(base, { Path: joined(path.join('/old', 'Scripts'), '/bin'), VIRTUAL_ENV: '/old' });
    expect(env).toEqual({ VIRTUAL_ENV: venv, Path: joined(path.join(venv, 'Scripts'), '/bin') });
  });

  it('acha o projeto subindo do cwd até o topo do checkout', async () => {
    await touch(path.join(base, '.git', 'HEAD'));
    const venv = await makeVenv(path.join(base, 'venv'));
    await fs.mkdir(path.join(base, 'pkg', 'deep'), { recursive: true });
    expect((await resolvePythonTerminalEnv(path.join(base, 'pkg', 'deep'), ENV))['VIRTUAL_ENV']).toBe(venv);
  });

  it('worktree com venv próprio usa o dela', async () => {
    const { root, worktree } = await makeWorktree();
    await makeVenv(path.join(root, '.venv'));
    const own = await makeVenv(path.join(worktree, '.venv'));
    expect((await resolvePythonTerminalEnv(worktree, ENV))['VIRTUAL_ENV']).toBe(own);
  });

  it('worktree com o .venv da raiz por symlink (pastas compartilhadas): segue o link e põe a src da worktree no PYTHONPATH', async () => {
    const { root, worktree } = await makeWorktree();
    const rootVenv = await makeVenv(path.join(root, '.venv'));
    await fs.symlink(rootVenv, path.join(worktree, '.venv'), 'junction');
    await fs.mkdir(path.join(worktree, 'src'));
    const env = await resolvePythonTerminalEnv(worktree, { ...ENV, PYTHONPATH: '/extra' });
    expect(env['VIRTUAL_ENV']).toBe(rootVenv);
    expect(env['PYTHONPATH']).toBe(joined(path.join(worktree, 'src'), '/extra'));
  });

  it('worktree sem venv usa o da raiz do projeto', async () => {
    const { root, worktree } = await makeWorktree();
    const rootVenv = await makeVenv(path.join(root, '.venv'));
    expect((await resolvePythonTerminalEnv(worktree, ENV))['VIRTUAL_ENV']).toBe(rootVenv);
  });

  it('layout src sem venv: só o PYTHONPATH', async () => {
    await touch(path.join(base, 'pyproject.toml'));
    await fs.mkdir(path.join(base, 'src'));
    expect(await resolvePythonTerminalEnv(base, ENV)).toEqual({ PYTHONPATH: path.join(base, 'src') });
  });

  it('projeto que não é Python não muda nada', async () => {
    await touch(path.join(base, '.git', 'HEAD'));
    await touch(path.join(base, 'package.json'), '{}');
    await fs.mkdir(path.join(base, 'src'));
    expect(await resolvePythonTerminalEnv(base, ENV)).toEqual({});
  });

  it('symlink quebrado e pasta sem pyvenv.cfg são ignorados', async () => {
    await touch(path.join(base, 'requirements.txt'));
    await fs.symlink(path.join(base, 'sumiu'), path.join(base, '.venv'), 'junction');
    await touch(path.join(base, 'env', 'bin', 'python'));
    expect(await resolvePythonTerminalEnv(base, ENV)).toEqual({});
  });

  it('troca um venv já ativo no ambiente do Bento e zera o PYTHONHOME', async () => {
    await touch(path.join(base, '.git', 'HEAD'));
    const venv = await makeVenv(path.join(base, '.venv'));
    const env = await resolvePythonTerminalEnv(base, { PATH: joined(path.join('/old/venv', 'bin'), '/usr/bin'), VIRTUAL_ENV: '/old/venv', PYTHONHOME: '/x' });
    expect(env).toEqual({ VIRTUAL_ENV: venv, PATH: joined(path.join(venv, 'bin'), '/usr/bin'), PYTHONHOME: '' });
  });
});
