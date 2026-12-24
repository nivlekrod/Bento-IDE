import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pythonShellEnv } from './PythonShellEnv';

let tmp: string;

function write(rel: string, content = ''): string {
  const file = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

const joined = (...folders: string[]): string => folders.join(path.delimiter);

function venvAt(rel: string, python = 'bin/python'): string {
  write(`${rel}/pyvenv.cfg`, 'home = /usr/bin\n');
  write(`${rel}/${python}`);
  return path.join(tmp, rel);
}

/** `root` (checkout principal) e `wt` (worktree dele), ambos com pyproject. */
function checkoutWithWorktree(): void {
  fs.mkdirSync(path.join(tmp, 'root/.git/worktrees/wt'), { recursive: true });
  write('wt/.git', `gitdir: ${path.join(tmp, 'root/.git/worktrees/wt')}\n`);
  write('root/pyproject.toml');
  write('wt/pyproject.toml');
}

beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento-theia-pyenv-')));
});

afterEach(async () => {
  await fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('pythonShellEnv (shell do Theia sem sessão tmux)', () => {
  it('aceita rootURI file:// e ativa o .venv, tirando o PYTHONHOME', () => {
    fs.mkdirSync(path.join(tmp, 'proj/.git'), { recursive: true });
    const venv = venvAt('proj/.venv');
    const env = pythonShellEnv(pathToFileURL(path.join(tmp, 'proj')).href, { PATH: '/bin' });
    expect(env).toEqual({ VIRTUAL_ENV: venv, PATH: joined(path.join(venv, 'bin'), '/bin'), PYTHONHOME: null });
  });

  it('venv feito no Windows: a pasta é Scripts, e o PATH mantém o nome que já tinha', () => {
    fs.mkdirSync(path.join(tmp, 'proj/.git'), { recursive: true });
    const venv = venvAt('proj/.venv', 'Scripts/python.exe');
    const env = pythonShellEnv(path.join(tmp, 'proj'), { Path: joined(path.join('/old', 'Scripts'), '/bin'), VIRTUAL_ENV: '/old' });
    expect(env).toEqual({ VIRTUAL_ENV: venv, Path: joined(path.join(venv, 'Scripts'), '/bin'), PYTHONHOME: null });
  });

  it('worktree com .venv da raiz por symlink: segue o link e põe a src da worktree no PYTHONPATH', () => {
    checkoutWithWorktree();
    const rootVenv = venvAt('root/.venv');
    fs.symlinkSync(rootVenv, path.join(tmp, 'wt/.venv'), 'junction');
    fs.mkdirSync(path.join(tmp, 'wt/src'));
    const env = pythonShellEnv(path.join(tmp, 'wt'), { PATH: '/bin' });
    expect(env['VIRTUAL_ENV']).toBe(rootVenv);
    expect(env['PYTHONPATH']).toBe(path.join(tmp, 'wt/src'));
  });

  it('worktree sem venv cai no da raiz; com venv próprio, usa o dela', () => {
    checkoutWithWorktree();
    const rootVenv = venvAt('root/venv');
    expect(pythonShellEnv(path.join(tmp, 'wt'), {})['VIRTUAL_ENV']).toBe(rootVenv);
    const own = venvAt('wt/env');
    expect(pythonShellEnv(path.join(tmp, 'wt'), {})['VIRTUAL_ENV']).toBe(own);
  });

  it('sobe de uma subpasta e troca o venv antigo do PATH', () => {
    fs.mkdirSync(path.join(tmp, 'proj/.git'), { recursive: true });
    const venv = venvAt('proj/.venv');
    fs.mkdirSync(path.join(tmp, 'proj/a/b'), { recursive: true });
    const env = pythonShellEnv(path.join(tmp, 'proj/a/b'), { PATH: joined(path.join('/velho', 'bin'), '/bin'), VIRTUAL_ENV: '/velho' });
    expect(env['PATH']).toBe(joined(path.join(venv, 'bin'), '/bin'));
  });

  it('fora de projeto Python, symlink quebrado ou pasta inexistente: nada muda', () => {
    write('js/package.json', '{}');
    expect(pythonShellEnv(path.join(tmp, 'js'), {})).toEqual({});
    write('py/requirements.txt');
    fs.symlinkSync(path.join(tmp, 'nada'), path.join(tmp, 'py/.venv'), 'junction');
    expect(pythonShellEnv(path.join(tmp, 'py'), {})).toEqual({});
    expect(pythonShellEnv(path.join(tmp, 'sumiu'), {})).toEqual({});
  });
});
