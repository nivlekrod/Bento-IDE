import fs from 'node:fs';
import path from 'node:path';
import { type Env, windowsPathFolders, windowsProgramFolders } from './windowsFolders';

/** Caminho do git: no Linux o do sistema; no Windows o do PATH e, sem ele, o da instalação padrão. */
export function locateGit(platform: NodeJS.Platform, env: Env, exists: (file: string) => boolean = fs.existsSync): string {
  if (platform !== 'win32') {
    return '/usr/bin/git';
  }
  const standard = windowsProgramFolders(env).map((base) => path.win32.join(base, 'Git', 'cmd'));
  const candidates = [...windowsPathFolders(env), ...standard].map((folder) => path.win32.join(folder, 'git.exe'));
  return candidates.find((file) => exists(file)) ?? 'git.exe';
}
