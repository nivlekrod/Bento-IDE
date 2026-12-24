import { describe, expect, it } from 'vitest';
import { baseName, isAbsolutePath, isInsideDirectory, joinPath, normalizeDirectory, parentOf, pathKey, relativeLabel, sameDirectory } from './paths';

describe('caminhos do Windows (só pelo formato do texto)', () => {
  it('absoluto: letra de drive com barra ou compartilhamento de rede; o resto não', () => {
    expect(['C:\\Users\\Zoé', 'd:/repo', '\\\\servidor\\pasta', '\\\\?\\C:\\repo', '/home/x'].map(isAbsolutePath)).toEqual([true, true, true, true, true]);
    expect(['C:repo', 'repo\\src', '..\\x', '', 'C:', '\\repo', '\\\\servidor'].map(isAbsolutePath)).toEqual([false, false, false, false, false, false, false]);
  });

  it('normaliza para a forma nativa: letra maiúscula, uma barra só, sem barra no fim', () => {
    expect(normalizeDirectory('c:/Users//Zoé Lima/repo\\')).toBe('C:\\Users\\Zoé Lima\\repo');
    expect(normalizeDirectory('c:\\')).toBe('C:\\');
    expect(normalizeDirectory('C:/')).toBe('C:\\');
    expect(normalizeDirectory('\\\\servidor\\pasta\\\\repo\\')).toBe('\\\\servidor\\pasta\\repo');
    expect(normalizeDirectory('\\\\?\\c:\\longo\\repo')).toBe('C:\\longo\\repo');
    expect(normalizeDirectory('\\\\?\\UNC\\servidor\\pasta')).toBe('\\\\servidor\\pasta');
  });

  it('a chave ignora caixa e tipo de barra: git (C:/) e realpath (C:\\) são a mesma pasta', () => {
    expect(pathKey('C:/Repo/Ação')).toBe(pathKey('c:\\repo\\AÇÃO\\'));
    expect(sameDirectory('C:/Repo', 'c:\\repo\\')).toBe(true);
    expect(sameDirectory('C:\\repo', 'D:\\repo')).toBe(false);
  });

  it('dentro de: respeita o limite do nome e o drive', () => {
    expect(isInsideDirectory('c:\\Repo\\src\\a.ts', 'C:/repo')).toBe(true);
    expect(isInsideDirectory('C:\\repo-2', 'C:\\repo')).toBe(false);
    expect(isInsideDirectory('D:\\repo\\src', 'C:\\repo')).toBe(false);
    expect(isInsideDirectory('C:\\Users', 'C:\\')).toBe(true);
    expect(isInsideDirectory('\\\\srv\\a\\x', '\\\\SRV\\a')).toBe(true);
  });

  it('pai, nome, junção e rótulo relativo (sempre com /)', () => {
    expect(parentOf('C:\\repo\\wt')).toBe('C:\\repo');
    expect(parentOf('C:\\repo')).toBe('C:\\');
    expect(parentOf('C:\\')).toBe('C:\\');
    expect(baseName('C:\\repo\\Minha pasta\\')).toBe('Minha pasta');
    expect(baseName('C:\\')).toBe('C:\\');
    expect(joinPath('C:\\repo', 'apps/web')).toBe('C:\\repo\\apps\\web');
    expect(joinPath('C:\\', 'repo')).toBe('C:\\repo');
    expect(relativeLabel('c:/repo/worktrees/FL-1', 'C:\\Repo')).toBe('worktrees/FL-1');
    expect(relativeLabel('C:\\repo\\', 'c:/repo')).toBe('.');
    expect(relativeLabel('D:\\outra', 'C:\\repo')).toBe('D:\\outra');
  });
});

describe('caminhos do Linux continuam como eram', () => {
  it('caixa importa e barra invertida é parte do nome', () => {
    expect(sameDirectory('/repo/', '/repo')).toBe(true);
    expect(sameDirectory('/Repo', '/repo')).toBe(false);
    expect(isInsideDirectory('/repo/src', '/repo')).toBe(true);
    expect(isInsideDirectory('/repo-2', '/repo')).toBe(false);
    expect(isInsideDirectory('/repo\\src', '/repo')).toBe(false);
    expect(pathKey('/repo/a\\b/')).toBe('/repo/a\\b');
  });

  it('pai, nome, junção e rótulo relativo', () => {
    expect(parentOf('/repo/wt/')).toBe('/repo');
    expect(parentOf('/repo')).toBe('/');
    expect(baseName('/home/dev/api/')).toBe('api');
    expect(baseName('/')).toBe('/');
    expect(joinPath('/repo', 'apps/web')).toBe('/repo/apps/web');
    expect(joinPath('/', 'repo')).toBe('/repo');
    expect(relativeLabel('/repo/worktrees/FL-1', '/repo')).toBe('worktrees/FL-1');
    expect(relativeLabel('/repo', '/repo/')).toBe('.');
    expect(relativeLabel('/fora', '/repo')).toBe('/fora');
  });
});
