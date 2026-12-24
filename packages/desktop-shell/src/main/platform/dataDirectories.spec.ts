import { describe, expect, it } from 'vitest';
import { dataDirectoriesFor } from './dataDirectories';

describe('dataDirectoriesFor', () => {
  it('Linux: as pastas de sempre, com ou sem XDG', () => {
    expect(dataDirectoriesFor('linux', {}, '/home/dev')).toEqual({
      config: '/home/dev/.config/bento',
      profiles: '/home/dev/.config/bento',
      worktrees: '/home/dev/.local/share/bento/worktrees'
    });
    expect(dataDirectoriesFor('linux', { XDG_CONFIG_HOME: '/c', XDG_DATA_HOME: ' /d ' }, '/home/dev')).toEqual({
      config: '/c/bento',
      profiles: '/c/bento',
      worktrees: '/d/bento/worktrees'
    });
  });

  it('Windows: configuração em Roaming; perfis e worktrees, que são grandes, em Local', () => {
    const env = { APPDATA: 'C:\\Users\\Zoé\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\Zoé\\AppData\\Local' };
    expect(dataDirectoriesFor('win32', env, 'C:\\Users\\Zoé')).toEqual({
      config: 'C:\\Users\\Zoé\\AppData\\Roaming\\bento',
      profiles: 'C:\\Users\\Zoé\\AppData\\Local\\bento',
      worktrees: 'C:\\Users\\Zoé\\AppData\\Local\\bento\\worktrees'
    });
  });

  it('Windows: sem as variáveis usa a pasta do usuário e ignora XDG herdado de um Git Bash', () => {
    expect(dataDirectoriesFor('win32', { XDG_CONFIG_HOME: '/c/x', APPDATA: '  ' }, 'C:\\Users\\Ana')).toEqual({
      config: 'C:\\Users\\Ana\\AppData\\Roaming\\bento',
      profiles: 'C:\\Users\\Ana\\AppData\\Local\\bento',
      worktrees: 'C:\\Users\\Ana\\AppData\\Local\\bento\\worktrees'
    });
  });
});
