import { describe, expect, it } from 'vitest';
import { bareFileNames, directoryEndingWith, normalizeRelativeTerm } from './terminalLinkPaths.js';

describe('normalizeRelativeTerm', () => {
  it('tira a barra final e o ./ inicial', () => {
    expect(normalizeRelativeTerm('app/llm/')).toBe('app/llm');
    expect(normalizeRelativeTerm('./app/llm/')).toBe('app/llm');
  });
  it('recusa caminho absoluto, home e ..', () => {
    expect(normalizeRelativeTerm('/etc/')).toBeUndefined();
    expect(normalizeRelativeTerm('~/x/y')).toBeUndefined();
    expect(normalizeRelativeTerm('a/../b')).toBeUndefined();
    expect(normalizeRelativeTerm('C:/proj/x')).toBeUndefined();
  });
});

describe('directoryEndingWith', () => {
  it('acha a pasta que termina no trecho', () => {
    expect(directoryEndingWith('/w/backend/app/llm/providers/x.ts', 'app/llm')).toBe('/w/backend/app/llm');
  });
  it('devolve undefined quando não há a pasta', () => {
    expect(directoryEndingWith('/w/backend/app/other/x.ts', 'app/llm')).toBeUndefined();
  });
});

describe('bareFileNames', () => {
  const texts = (line: string) => bareFileNames(line).map((item) => item.text);

  it('pega nome sem pasta no formato do Claude, com linha e coluna', () => {
    expect(texts('● Write(FaturamentoFormModal.datas.spec.ts)')).toEqual(['FaturamentoFormModal.datas.spec.ts']);
    expect(texts('Edited README.md and package.json.')).toEqual(['README.md', 'package.json']);
    expect(texts('erro em app.vue:40:3 aqui')).toEqual(['app.vue:40:3']);
  });

  it('deixa de fora caminho com pasta, URL, e-mail e versão', () => {
    expect(texts('src/components/Modal.vue')).toEqual([]);
    expect(texts('veja https://github.com/x e github.com/y')).toEqual([]);
    expect(texts('mande para dev@bento.local')).toEqual([]);
    expect(texts('versão v1.2 e 3.14')).toEqual([]);
  });

  it('devolve a posição na linha', () => {
    expect(bareFileNames('ok: a.ts')).toEqual([{ startIndex: 4, text: 'a.ts' }]);
  });
});
