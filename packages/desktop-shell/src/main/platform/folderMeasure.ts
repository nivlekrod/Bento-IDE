import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { type FolderMeasure } from '../shared/folderMeasure';
import { type Env, windowsSystemProgram } from './windowsFolders';

const LIMITS = { encoding: 'latin1', timeout: 120_000, windowsHide: true } as const;

/** `du -sk` imprime "<KiB>\t<pasta>"; devolve bytes. */
export function parseDuKilobytes(output: string): number | null {
  const kib = Number(/^(\d+)\s/.exec(output.trim())?.[1] ?? NaN);
  return Number.isFinite(kib) ? kib * 1024 : null;
}

/** Resumo do `robocopy`: pastas, arquivos e bytes, nessa ordem e com seis números cada; só os nomes mudam com o idioma. */
export function parseRobocopyBytes(output: string): number | null {
  const totals = [...output.matchAll(/:\s+(\d+)(?:\s+\d+){5}[ \t]*\r?$/gm)];
  return totals[2] ? Number(totals[2][1]) : null;
}

/** Sem permissão em alguma subpasta os dois saem com erro, mas imprimem o total do que leram. */
function outputOf(program: string, args: ReadonlyArray<string>): Promise<string> {
  return new Promise((resolve) => {
    execFile(program, [...args], LIMITS, (_error, stdout) => resolve(stdout));
  });
}

const linuxFolderMeasure: FolderMeasure = async (directory, exclude) =>
  parseDuKilobytes(await outputOf('/usr/bin/du', ['-sk', '-x', ...exclude.map((dir) => `--exclude=${dir}`), directory]));

/** `/L` só lista: nada é copiado, e o destino nem chega a existir. `/XJ` não segue junction nem link. */
function windowsFolderMeasure(env: Env): FolderMeasure {
  const robocopy = windowsSystemProgram(env, 'Robocopy.exe');
  const nowhere = path.join(os.tmpdir(), 'bento-so-mede');
  const flags = ['/L', '/E', '/XJ', '/BYTES', '/NFL', '/NDL', '/NJH', '/R:0', '/W:0'];
  return async (directory, exclude) => parseRobocopyBytes(await outputOf(robocopy, [directory, nowhere, ...flags, ...(exclude.length > 0 ? ['/XD', ...exclude] : [])]));
}

/** Mede fora do processo do app: uma pasta de projeto passa fácil de 70 mil arquivos. */
export function createFolderMeasure(platform: NodeJS.Platform, env: Env): FolderMeasure {
  return platform === 'win32' ? windowsFolderMeasure(env) : linuxFolderMeasure;
}
