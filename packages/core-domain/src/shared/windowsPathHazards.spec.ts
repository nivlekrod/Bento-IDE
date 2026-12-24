import { describe, expect, it } from 'vitest';
import { isWindowsPathHazard } from './windowsPathHazards';

const ROOT = 'C:\\Users\\Ana\\proj com espaço';

describe('isWindowsPathHazard', () => {
  it('nome comum passa, com espaço, acento, ponto e qualquer barra', () => {
    for (const input of ['src/a.ts', 'src\\ação nova.ts', '..\\vizinha\\b.ts', '.', './x', `${ROOT}\\a.ts`, 'c:/users/ana/x.ts', 'console.ts', 'nulo.txt', 'com10.ts', '.env']) {
      expect([input, isWindowsPathHazard(ROOT, input)]).toEqual([input, false]);
    }
  });

  it('dispositivo do Windows nunca é arquivo, em qualquer pasta e com qualquer extensão', () => {
    for (const input of ['NUL', 'src/con', 'aux.txt', 'COM1.log', 'lpt9', 'COM¹', 'CONIN$', 'prn .txt', 'nul/a.ts']) {
      expect([input, isWindowsPathHazard(ROOT, input)]).toEqual([input, true]);
    }
  });

  it('fluxo escondido (`arquivo:nome`) e caminho relativo a outra unidade são recusados', () => {
    for (const input of ['a.ts:segredo', 'a.ts::$DATA', 'src:x/a.ts', 'D:a.ts', 'C:']) {
      expect([input, isWindowsPathHazard(ROOT, input)]).toEqual([input, true]);
    }
  });

  it('ponto ou espaço no fim, que o Windows descarta em silêncio, é recusado', () => {
    for (const input of ['.env.', '.env ', 'src. /a.ts', '.. /fora', '...']) {
      expect([input, isWindowsPathHazard(ROOT, input)]).toEqual([input, true]);
    }
  });

  it('rede e prefixo de dispositivo são recusados antes de tocar no disco (abrir já manda a credencial)', () => {
    for (const input of ['\\\\servidor\\pasta\\a.ts', '//servidor/pasta/a.ts', '\\\\?\\C:\\Users\\Ana\\a.ts', '\\\\.\\pipe\\x', '//./pipe/x', '/\\servidor/pasta']) {
      expect([input, isWindowsPathHazard(ROOT, input)]).toEqual([input, true]);
    }
  });

  it('projeto numa pasta de rede: só o mesmo compartilhamento', () => {
    const share = '\\\\servidor\\times\\proj';
    expect(isWindowsPathHazard(share, '\\\\SERVIDOR\\Times\\proj\\a.ts')).toBe(false);
    expect(isWindowsPathHazard(share, 'src/a.ts')).toBe(false);
    expect(isWindowsPathHazard(share, '\\\\servidor\\outros\\a.ts')).toBe(true);
    expect(isWindowsPathHazard(share, '\\\\outro\\times\\a.ts')).toBe(true);
  });

  it('pasta POSIX: nada muda, esses nomes são arquivos comuns', () => {
    for (const input of ['aux', 'a:b', 'nome.', '//x/y', 'fim ']) {
      expect([input, isWindowsPathHazard('/home/ana/proj', input)]).toEqual([input, false]);
    }
  });
});
