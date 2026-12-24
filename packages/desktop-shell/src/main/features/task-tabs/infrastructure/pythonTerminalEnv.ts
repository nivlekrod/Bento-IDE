import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Ambiente Python de todo terminal do Bento (R52), como no PyCharm: o terminal já nasce com o
 * virtualenv do projeto. Só `stat`/`realpath` e a leitura do arquivo `.git` da worktree; nada do
 * projeto é executado. Ativar = venv/bin (`Scripts` no Windows) na frente do PATH + VIRTUAL_ENV
 * (vale para qualquer shell, fish incluso; `source bin/activate` não). A mesma detecção, síncrona, vive no backend do Theia
 * (`tmux-terminal/PythonShellEnv.ts`): mudou aqui, mude lá.
 */

const VENV_NAMES = ['.venv', 'venv', 'env'];
/** Onde o venv guarda o Python: o formato vem de quem o criou. */
const VENV_PYTHONS = [['bin', 'python'], ['Scripts', 'python.exe']] as const;
const PROJECT_MARKERS = ['pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'Pipfile', 'uv.lock', 'poetry.lock'];
const PACKAGE_MARKERS = ['pyproject.toml', 'setup.py', 'setup.cfg'];
/** Quantas pastas acima do cwd procurar o topo do checkout (`.git`). */
const MAX_LEVELS = 8;

type Env = Readonly<Record<string, string | undefined>>;

async function isFile(target: string): Promise<boolean> {
  return (await fs.stat(target).catch(() => null))?.isFile() === true;
}

async function isDirectory(target: string): Promise<boolean> {
  return (await fs.stat(target).catch(() => null))?.isDirectory() === true;
}

async function hasAny(dir: string, names: ReadonlyArray<string>): Promise<boolean> {
  for (const name of names) {
    if (await isFile(path.join(dir, name))) {
      return true;
    }
  }
  return false;
}

interface Venv {
  readonly dir: string;
  readonly programs: string;
}

/** Venv válido na pasta (symlink seguido; quebrado, sem `pyvenv.cfg` ou sem o Python = ignorado). */
async function findVenv(dir: string): Promise<Venv | null> {
  for (const name of VENV_NAMES) {
    const real = await fs.realpath(path.join(dir, name)).catch(() => null);
    if (!real || !(await isFile(path.join(real, 'pyvenv.cfg')))) {
      continue;
    }
    for (const [programs, python] of VENV_PYTHONS) {
      if (await isFile(path.join(real, programs, python))) {
        return { dir: real, programs: path.join(real, programs) };
      }
    }
  }
  return null;
}

/** Pastas do cwd até o topo do checkout (quem tem `.git`); sem checkout por perto, só o cwd. */
async function checkoutLevels(cwd: string): Promise<string[]> {
  const levels: string[] = [];
  let current = path.resolve(cwd);
  for (let i = 0; i < MAX_LEVELS; i += 1) {
    levels.push(current);
    if (await fs.lstat(path.join(current, '.git')).catch(() => null)) {
      return levels;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return [path.resolve(cwd)];
}

/** Raiz do projeto quando `top` é uma worktree (`.git` arquivo com `gitdir: <raiz>/.git/worktrees/<nome>`). */
async function worktreeRootOf(top: string): Promise<string | null> {
  const content = await fs.readFile(path.join(top, '.git'), 'utf8').catch(() => null);
  const gitdir = content?.match(/^gitdir:\s*(.+)$/m)?.[1]?.trim();
  if (!gitdir) {
    return null;
  }
  const match = path.resolve(top, gitdir).match(/^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/);
  return match?.[1] ?? null;
}

interface PythonProject {
  readonly dir: string;
  readonly venv: Venv | null;
}

/** Pasta do projeto Python mais próxima do cwd (venv ou marcador) e o venv dela, ou o da raiz. */
async function findPythonProject(cwd: string): Promise<PythonProject | null> {
  const levels = await checkoutLevels(cwd);
  for (const dir of levels) {
    const venv = await findVenv(dir);
    if (venv || (await hasAny(dir, PROJECT_MARKERS))) {
      return { dir, venv: venv ?? (await rootVenvFor(dir, levels[levels.length - 1] ?? dir)) };
    }
  }
  return null;
}

/** Worktree sem venv: usa o da mesma pasta na raiz do projeto. */
async function rootVenvFor(dir: string, top: string): Promise<Venv | null> {
  const root = await worktreeRootOf(top);
  return root ? findVenv(path.join(root, path.relative(top, dir))) : null;
}

/** No Windows a variável costuma se chamar `Path`. */
function pathKeyOf(env: Env): string {
  return 'PATH' in env ? 'PATH' : (Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH');
}

function prependPath(entry: string, current: string | undefined, drop: ReadonlyArray<string>): string {
  const rest = (current ?? '').split(path.delimiter).filter((item) => item.length > 0 && item !== entry && !drop.includes(item));
  return [entry, ...rest].join(path.delimiter);
}

/**
 * Variáveis para o terminal aberto em `cwd`; {} fora de projeto Python. Com layout `src/`, a `src`
 * da própria pasta vai na frente do PYTHONPATH: numa worktree que usa o `.venv` da raiz por
 * symlink com `pip install -e .`, o import cairia no código da raiz.
 */
export async function resolvePythonTerminalEnv(cwd: string, base: Env = process.env): Promise<Record<string, string>> {
  const project = await findPythonProject(cwd).catch(() => null);
  if (!project) {
    return {};
  }
  const env: Record<string, string> = {};
  if (project.venv) {
    const old = base['VIRTUAL_ENV'];
    const pathKey = pathKeyOf(base);
    env['VIRTUAL_ENV'] = project.venv.dir;
    env[pathKey] = prependPath(project.venv.programs, base[pathKey], old ? VENV_PYTHONS.map(([programs]) => path.join(old, programs)) : []);
    if (base['PYTHONHOME'] !== undefined) {
      env['PYTHONHOME'] = ''; // vazio = sem PYTHONHOME para o Python; o tmux não sabe tirar variável
    }
  }
  const src = path.join(project.dir, 'src');
  if ((await isDirectory(src)) && (await hasAny(project.dir, PACKAGE_MARKERS))) {
    env['PYTHONPATH'] = prependPath(src, base['PYTHONPATH'], []);
  }
  return env;
}
