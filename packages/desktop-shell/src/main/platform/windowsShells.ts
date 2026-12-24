import fs from 'node:fs';
import path from 'node:path';
import { type ProgramLookup } from '../shared/programLookup';
import { type SessionShells } from '../shared/sessionShells';
import { locateGit } from './gitBinary';
import { type Env, windowsPowerShell } from './windowsFolders';

/** Existe, mesmo como atalho da loja (que não deixa ler o alvo). */
const isThere = (file: string): boolean => fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;

/** O bash que vem com o Git: o Claude Code usa o mesmo, na mesma ordem. */
function gitBash(env: Env, exists: (file: string) => boolean): string | null {
  const folder = path.win32.dirname(locateGit('win32', env, exists));
  const candidates = [env['CLAUDE_CODE_GIT_BASH_PATH']?.trim() ?? '', ...['..', '..\\..'].map((up) => path.win32.join(folder, up, 'bin', 'bash.exe'))];
  return candidates.find((file) => path.win32.isAbsolute(file) && exists(file)) ?? null;
}

/** Shells dos terminais: `BENTO_SHELL` manda; senão o PowerShell 7; senão o que vem com o Windows. */
export async function findWindowsShells(env: Env, programs: ProgramLookup, exists: (file: string) => boolean = isThere): Promise<SessionShells> {
  const chosen = env['BENTO_SHELL']?.trim() ?? '';
  const store = path.win32.join(env['LOCALAPPDATA'] ?? '', 'Microsoft', 'WindowsApps', 'pwsh.exe');
  const candidates = [chosen, (await programs.find('pwsh')) ?? '', store].filter((file) => path.win32.isAbsolute(file));
  return { interactive: candidates.find(exists) ?? windowsPowerShell(env), bash: gitBash(env, exists) };
}
