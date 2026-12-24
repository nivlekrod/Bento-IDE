import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Virtualenv do projeto no terminal do Theia que não cai numa sessão tmux do Bento (R52). Versão
 * síncrona (a fábrica do ShellProcess é síncrona) da detecção do main, em
 * `desktop-shell/.../task-tabs/infrastructure/pythonTerminalEnv.ts`: mudou lá, mude aqui.
 * Só stat/realpath e o arquivo `.git` da worktree; nada do projeto roda.
 */

const VENVS = ['.venv', 'venv', 'env'];
/** Pasta dos programas de um venv feito no Linux e no Windows. */
const PROGRAMS = ['bin', 'Scripts'];
const MARKERS = ['pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'Pipfile', 'uv.lock', 'poetry.lock'];
const PACKAGE = new Set(['pyproject.toml', 'setup.py', 'setup.cfg']);

const statOf = (target: string): fs.Stats | undefined => fs.statSync(target, { throwIfNoEntry: false });
const fileExists = (target: string): boolean => statOf(target)?.isFile() === true;

const programsOf = (venv: string): string | null =>
  PROGRAMS.map((name) => path.join(venv, name)).find((folder) => fileExists(path.join(folder, 'python')) || fileExists(path.join(folder, 'python.exe'))) ?? null;

function venvIn(dir: string): string | null {
  for (const name of VENVS) {
    let real: string;
    try {
      real = fs.realpathSync(path.join(dir, name));
    } catch {
      continue; // não existe ou symlink quebrado
    }
    if (fileExists(path.join(real, 'pyvenv.cfg')) && programsOf(real)) {
      return real;
    }
  }
  return null;
}

/** Do cwd ao topo do checkout (até 8 níveis); sem `.git` por perto, só o próprio cwd. */
function upToCheckout(cwd: string): string[] {
  const chain = [cwd];
  while (chain.length <= 8) {
    const last = chain[chain.length - 1] as string;
    if (fs.lstatSync(path.join(last, '.git'), { throwIfNoEntry: false })) {
      return chain;
    }
    if (path.dirname(last) === last) {
      break;
    }
    chain.push(path.dirname(last));
  }
  return [cwd];
}

function mainCheckoutOf(top: string): string | null {
  try {
    const pointer = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(path.join(top, '.git'), 'utf8'))?.[1];
    const parts = pointer ? path.resolve(top, pointer.trim()).split(path.sep) : [];
    const at = parts.lastIndexOf('worktrees');
    return at >= 2 && parts[at - 1] === '.git' && at === parts.length - 2 ? parts.slice(0, at - 1).join(path.sep) : null;
  } catch {
    return null; // `.git` é pasta (checkout principal) ou não existe
  }
}

function joinFront(entry: string, list: string | null | undefined, skip: ReadonlyArray<string> = []): string {
  const kept = (list ?? '').split(path.delimiter).filter((item) => item !== '' && item !== entry && !skip.includes(item));
  return [entry, ...kept].join(path.delimiter);
}

interface Found {
  readonly dir: string;
  readonly venv: string | null;
  readonly isPackage: boolean;
}

/** Primeira pasta da cadeia com venv ou marcador de projeto Python. */
function locate(chain: ReadonlyArray<string>): Found | null {
  const top = chain[chain.length - 1] as string;
  for (const dir of chain) {
    const names = fs.readdirSync(dir).filter((name) => MARKERS.includes(name));
    const own = venvIn(dir);
    if (own !== null || names.length > 0) {
      const main = own === null ? mainCheckoutOf(top) : null;
      const venv = own ?? (main ? venvIn(path.join(main, path.relative(top, dir))) : null);
      return { dir, venv, isPackage: names.some((name) => PACKAGE.has(name)) };
    }
  }
  return null;
}

type ShellEnv = Readonly<Record<string, string | null | undefined>>;

function safeLocate(rawCwd: string): Found | null {
  try {
    return locate(upToCheckout(path.resolve(rawCwd.startsWith('file:') ? fileURLToPath(rawCwd) : rawCwd)));
  } catch {
    return null; // pasta sumiu ou sem permissão: shell sem mudança
  }
}

/** No Windows a variável costuma se chamar `Path`; uma segunda, `PATH`, apagaria a primeira. */
function pathNameIn(current: ShellEnv): string {
  return 'PATH' in current ? 'PATH' : (Object.keys(current).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH');
}

/**
 * Variáveis a pôr no shell aberto em `rawCwd` (`file://` aceito); {} fora de projeto Python.
 * PYTHONHOME null = removido. Layout `src/`: a src da pasta vai na frente do PYTHONPATH (worktree
 * com o `.venv` da raiz por symlink e `pip install -e .` importaria o código da raiz).
 */
export function pythonShellEnv(rawCwd: string, current: ShellEnv): Record<string, string | null> {
  const found = safeLocate(rawCwd);
  const out: Record<string, string | null> = {};
  if (found?.venv) {
    const old = current['VIRTUAL_ENV'];
    const key = pathNameIn(current);
    out['VIRTUAL_ENV'] = found.venv;
    out[key] = joinFront(programsOf(found.venv) ?? found.venv, current[key], old ? PROGRAMS.map((name) => path.join(old, name)) : []);
    out['PYTHONHOME'] = null;
  }
  const src = found ? path.join(found.dir, 'src') : '';
  if (found?.isPackage && statOf(src)?.isDirectory()) {
    out['PYTHONPATH'] = joinFront(src, current['PYTHONPATH']);
  }
  return out;
}
