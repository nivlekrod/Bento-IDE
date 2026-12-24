import path from 'node:path';

export type Env = Readonly<Record<string, string | undefined>>;

/**
 * Pastas absolutas do PATH. Entrada relativa (`.`) fica de fora: rodaria um `git.exe` que o próprio
 * repositório aberto trouxesse.
 */
export function windowsPathFolders(env: Env): string[] {
  const value = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? '';
  return value
    .split(';')
    .map((entry) => entry.trim().replace(/^"|"$/g, ''))
    .filter((entry) => path.win32.isAbsolute(entry));
}

/** Pastas em que os instaladores põem programas: a máquina toda (64 e 32 bits) e só o usuário. */
export function windowsProgramFolders(env: Env): string[] {
  const local = env['LOCALAPPDATA'];
  return [env['ProgramFiles'], env['ProgramW6432'], env['ProgramFiles(x86)'], local && path.win32.join(local, 'Programs')].filter((base): base is string => Boolean(base));
}

/** Programa do próprio Windows, pela pasta do sistema: nunca pelo PATH. */
export function windowsSystemProgram(env: Env, ...parts: string[]): string {
  return path.win32.join(env['SystemRoot'] ?? env['SYSTEMROOT'] ?? 'C:\\Windows', 'System32', ...parts);
}

export const windowsPowerShell = (env: Env): string => windowsSystemProgram(env, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
