import { describe, expect, it } from 'vitest';
import { locateGit } from './gitBinary';

const only = (...files: string[]) => (file: string) => files.includes(file);

describe('locateGit', () => {
  it('Linux: o git do sistema', () => {
    expect(locateGit('linux', {}, () => true)).toBe('/usr/bin/git');
  });

  it('Windows: git.exe da pasta que está no PATH (entre aspas, com espaço), nunca o da pasta atual', () => {
    const env = { Path: '.;ferramentas;"C:\\Meus Programas\\Git\\cmd";C:\\outro' };
    const found = only('git.exe', '.\\git.exe', 'ferramentas\\git.exe', 'C:\\Meus Programas\\Git\\cmd\\git.exe');
    expect(locateGit('win32', env, found)).toBe('C:\\Meus Programas\\Git\\cmd\\git.exe');
  });

  it('Windows: fora do PATH, procura onde o Git for Windows instala (máquina e usuário)', () => {
    const env = { PATH: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\Ana\\AppData\\Local' };
    expect(locateGit('win32', env, only('C:\\Program Files\\Git\\cmd\\git.exe'))).toBe('C:\\Program Files\\Git\\cmd\\git.exe');
    const perUser = 'C:\\Users\\Ana\\AppData\\Local\\Programs\\Git\\cmd\\git.exe';
    expect(locateGit('win32', env, only(perUser))).toBe(perUser);
  });

  it('Windows: sem git instalado devolve o nome, e a chamada falha com o erro de sempre', () => {
    expect(locateGit('win32', {}, () => false)).toBe('git.exe');
  });
});
