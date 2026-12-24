import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { windowsPending } from '@bento/test-support';
import { pythonShellEnv } from './PythonShellEnv';

let tmp: string;

function write(rel: string, content = ''): string {
  const file = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

function venvAt(rel: string): string {
  write(`${rel}/pyvenv.cfg`, 'home = /usr/bin\n');
  write(`${rel}/bin/python`);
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
  windowsPending('M4', 'venv com Scripts e PATH com ;').it('aceita rootURI file:// e ativa o .venv, tirando o PYTHONHOME', () => {
    fs.mkdirSync(path.join(tmp, 'proj/.git'), { recursive: true });
    const venv = venvAt('proj/.venv');
    const env = pythonShellEnv(pathToFileURL(path.join(tmp, 'proj')).href, { PATH: '/bin' });
    expect(env).toEqual({ VIRTUAL_ENV: venv, PATH: `${venv}/bin:/bin`, PYTHONHOME: null });
  });

  windowsPending('M4', 'venv com Scripts e PATH com ;').it('worktree com .venv da raiz por symlink: segue o link e põe a src da worktree no PYTHONPATH', () => {
    checkoutWithWorktree();
    const rootVenv = venvAt('root/.venv');
    fs.symlinkSync(rootVenv, path.join(tmp, 'wt/.venv'), 'dir');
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

  windowsPending('M4', 'venv com Scripts e PATH com ;').it('sobe de uma subpasta e troca o venv antigo do PATH', () => {
    fs.mkdirSync(path.join(tmp, 'proj/.git'), { recursive: true });
    const venv = venvAt('proj/.venv');
    fs.mkdirSync(path.join(tmp, 'proj/a/b'), { recursive: true });
    const env = pythonShellEnv(path.join(tmp, 'proj/a/b'), { PATH: '/velho/bin:/bin', VIRTUAL_ENV: '/velho' });
    expect(env['PATH']).toBe(`${venv}/bin:/bin`);
  });

  windowsPending('M4', 'venv com Scripts e PATH com ;').it('fora de projeto Python, symlink quebrado ou pasta inexistente: nada muda', () => {
    write('js/package.json', '{}');
    expect(pythonShellEnv(path.join(tmp, 'js'), {})).toEqual({});
    write('py/requirements.txt');
    fs.symlinkSync(path.join(tmp, 'nada'), path.join(tmp, 'py/.venv'));
    expect(pythonShellEnv(path.join(tmp, 'py'), {})).toEqual({});
    expect(pythonShellEnv(path.join(tmp, 'sumiu'), {})).toEqual({});
  });
});
