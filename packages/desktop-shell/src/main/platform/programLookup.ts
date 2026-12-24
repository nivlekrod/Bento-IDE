import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { type ProgramLookup } from '../shared/programLookup';
import { type Env, windowsPathFolders, windowsProgramFolders } from './windowsFolders';

const execFileAsync = promisify(execFile);

/** Começo do arquivo; null se ele não existe ou não abre. */
export type ReadStart = (file: string, bytes: number) => Promise<string | null>;

async function isExecutableFile(file: string): Promise<boolean> {
  try {
    await fs.access(file, fs.constants.X_OK);
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

async function which(name: string): Promise<string | null> {
  const found = await execFileAsync('which', [name], { encoding: 'utf-8' }).catch(() => null);
  return found?.stdout.trim() || null;
}

/** Linux: o do PATH; o Claude também nas pastas em que os instaladores dele põem. */
function linuxPrograms(home: string): ProgramLookup {
  return {
    find: async (name) => {
      const installed = name === 'claude' ? [path.join(home, '.local', 'bin', name), `/usr/local/bin/${name}`, `/usr/bin/${name}`] : [];
      for (const candidate of [await which(name), ...installed]) {
        if (candidate && (await isExecutableFile(candidate))) {
          return candidate;
        }
      }
      return null;
    }
  };
}

const EXTENSIONS = ['.exe', '.cmd', '.bat'];
/** Alvo de um atalho do npm, do pnpm ou do yarn: caminho a partir da pasta do próprio atalho. */
const SHIM_TARGET = /"%(?:~dp0|dp0%)\\?([^"%]+\.(?:exe|[cm]?js))"/gi;
const SHIM_BYTES = 8192;

async function readStart(file: string, bytes: number): Promise<string | null> {
  const handle = await fs.open(file, 'r').catch(() => null);
  try {
    const { buffer, bytesRead } = (await handle?.read(Buffer.alloc(bytes), 0, bytes, 0)) ?? {};
    return buffer?.toString('utf-8', 0, bytesRead) ?? null;
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

/**
 * O que abre de verdade por trás de um arquivo. `.cmd` e `.bat` não abrem sem shell (`EINVAL`, por
 * segurança do Node) e passar argumento por `cmd.exe` não é seguro: vale o programa que eles chamam.
 * `.exe` sem o cabeçalho `MZ` é o texto que o npm deixa quando a instalação não terminou; o atalho da
 * loja (`WindowsApps`) nem abre para leitura.
 */
async function openable(file: string, read: ReadStart): Promise<string | null> {
  if (/\.exe$/i.test(file)) {
    return (await read(file, 2)) === 'MZ' ? file : null;
  }
  if (/\.[cm]?js$/i.test(file)) {
    return (await read(file, 1)) === null ? null : file;
  }
  const targets = [...((await read(file, SHIM_BYTES)) ?? '').matchAll(SHIM_TARGET)]
    .map(([, target = '']) => path.win32.join(path.win32.dirname(file), target))
    .filter((target) => path.win32.basename(target).toLowerCase() !== 'node.exe');
  return firstOpenable(targets, read);
}

async function firstOpenable(files: ReadonlyArray<string>, read: ReadStart): Promise<string | null> {
  for (const file of files) {
    const found = await openable(file, read);
    if (found) {
      return found;
    }
  }
  return null;
}

/** PATH primeiro; depois onde cada instalador põe, porque o app aberto não vê o PATH que mudou. */
function windowsPrograms(env: Env, home: string, read: ReadStart): ProgramLookup {
  const roaming = env['APPDATA'] || path.win32.join(home, 'AppData', 'Roaming');
  const local = env['LOCALAPPDATA'] || path.win32.join(home, 'AppData', 'Local');
  const installers = [
    path.win32.join(home, '.local', 'bin'),
    path.win32.join(roaming, 'npm'),
    path.win32.join(local, 'Microsoft', 'WinGet', 'Links'),
    path.win32.join(local, 'pnpm')
  ];
  const programs = windowsProgramFolders({ ...env, LOCALAPPDATA: local });
  return {
    find: (name) => {
      const folders = [...windowsPathFolders(env), ...installers, ...programs.map((base) => path.win32.join(base, name))];
      return firstOpenable(folders.flatMap((folder) => EXTENSIONS.map((extension) => path.win32.join(folder, `${name}${extension}`))), read);
    }
  };
}

export function createProgramLookup(platform: NodeJS.Platform, env: Env, home: string, read: ReadStart = readStart): ProgramLookup {
  return platform === 'win32' ? windowsPrograms(env, home, read) : linuxPrograms(home);
}
