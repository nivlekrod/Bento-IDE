import path from 'node:path';

type Env = Readonly<Record<string, string | undefined>>;

export interface DataDirectories {
  /** Configuração: arquivos pequenos (registro, abas, contas, cofre). */
  readonly config: string;
  /** Perfis do Claude e do navegador: grandes, não devem viajar com o perfil Roaming do Windows. */
  readonly profiles: string;
  readonly worktrees: string;
}

function linuxDirectories(env: Env, home: string): DataDirectories {
  const config = path.posix.join(env['XDG_CONFIG_HOME']?.trim() || path.posix.join(home, '.config'), 'bento');
  const data = path.posix.join(env['XDG_DATA_HOME']?.trim() || path.posix.join(home, '.local', 'share'), 'bento');
  return { config, profiles: config, worktrees: path.posix.join(data, 'worktrees') };
}

function windowsDirectories(env: Env, home: string): DataDirectories {
  const roaming = env['APPDATA']?.trim() || path.win32.join(home, 'AppData', 'Roaming');
  const local = path.win32.join(env['LOCALAPPDATA']?.trim() || path.win32.join(home, 'AppData', 'Local'), 'bento');
  return { config: path.win32.join(roaming, 'bento'), profiles: local, worktrees: path.win32.join(local, 'worktrees') };
}

/** Onde o Bento guarda os dados em cada sistema. */
export function dataDirectoriesFor(platform: NodeJS.Platform, env: Env, home: string): DataDirectories {
  return platform === 'win32' ? windowsDirectories(env, home) : linuxDirectories(env, home);
}
