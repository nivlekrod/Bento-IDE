import fs from 'node:fs';
import path from 'node:path';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Pastas absolutas do PATH. Entrada relativa (`.`) fica de fora: rodaria um `git.exe` que o próprio
 * repositório aberto trouxesse.
 */
function windowsPathFolders(env: Env): string[] {
  const value = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? '';
  return value
    .split(';')
    .map((entry) => entry.trim().replace(/^"|"$/g, ''))
    .filter((entry) => path.win32.isAbsolute(entry));
}

/** Onde o Git for Windows instala: para a máquina toda ou só para o usuário. */
function standardFolders(env: Env): string[] {
  const local = env['LOCALAPPDATA'];
  return [env['ProgramFiles'], env['ProgramW6432'], env['ProgramFiles(x86)'], local && path.win32.join(local, 'Programs')]
    .filter((base): base is string => Boolean(base))
    .map((base) => path.win32.join(base, 'Git', 'cmd'));
}

/** Caminho do git: no Linux o do sistema; no Windows o do PATH e, sem ele, o da instalação padrão. */
export function locateGit(platform: NodeJS.Platform, env: Env, exists: (file: string) => boolean = fs.existsSync): string {
  if (platform !== 'win32') {
    return '/usr/bin/git';
  }
  const candidates = [...windowsPathFolders(env), ...standardFolders(env)].map((folder) => path.win32.join(folder, 'git.exe'));
  return candidates.find((file) => exists(file)) ?? 'git.exe';
}
