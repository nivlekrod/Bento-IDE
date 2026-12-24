import { describe, expect, it } from 'vitest';
import { ProjectPath } from './ProjectPath';

function pathOf(raw: string): ProjectPath {
  const result = ProjectPath.create(raw);
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

describe('ProjectPath no Windows', () => {
  it('aceita drive e rede, com espaço e acento, na forma nativa', () => {
    expect(pathOf(' c:/Users/José Ávila/Meu Projeto\\ ').value).toBe('C:\\Users\\José Ávila\\Meu Projeto');
    expect(pathOf('\\\\servidor\\times\\api').value).toBe('\\\\servidor\\times\\api');
    expect(pathOf('C:\\Users\\José Ávila\\Meu Projeto').folderName).toBe('Meu Projeto');
    expect(pathOf('D:\\').folderName).toBe('D:\\');
  });

  it('a mesma pasta escrita de outro jeito é igual (não vincula duas vezes)', () => {
    expect(pathOf('C:\\Repo\\API').equals(pathOf('c:/repo/api/'))).toBe(true);
    expect(pathOf('C:\\repo').equals(pathOf('D:\\repo'))).toBe(false);
  });

  it('recusa caminho relativo ao drive ou à pasta atual', () => {
    expect(['C:repo', 'repo\\api', '..\\repo'].map((raw) => ProjectPath.create(raw).ok)).toEqual([false, false, false]);
  });
});

describe('ProjectPath no Linux', () => {
  it('colapsa barras, tira a do fim e diferencia maiúscula', () => {
    expect(pathOf('/home//user/api///').value).toBe('/home/user/api');
    expect(pathOf('/').folderName).toBe('/');
    expect(pathOf('/home/API').equals(pathOf('/home/api'))).toBe(false);
  });
});
