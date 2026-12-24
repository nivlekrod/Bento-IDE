import { describe, expect, it } from 'vitest';
import { parseDuKilobytes, parseRobocopyBytes } from './folderMeasure';

describe('tamanho de pasta', () => {
  it('lê o total do du em bytes', () => {
    expect(parseDuKilobytes('804\t/tmp/root\n')).toBe(804 * 1024);
    expect(parseDuKilobytes('')).toBeNull();
  });

  it('lê os bytes do resumo do robocopy em qualquer idioma: é a terceira linha de seis números', () => {
    const portuguese = [
      '2026/12/24 11:14:38 ERRO 5 (0x00000005) Acessando o Diret¢rio de Origem C:\\x\\',
      '               Total   Copiada  IgnoradaIncompatibilidade     FALHA    Extras',
      'Diret¢rios:             5             4         1         0         0         0',
      ' Arquivos:             3             3         0         0         0         0',
      '    Bytes: 3000000900000 3000000900000         0         0         0         0',
      'N.§ de Vezes:       0:00:00       0:00:00                       0:00:00   0:00:00'
    ].join('\r\n');
    expect(parseRobocopyBytes(portuguese)).toBe(3_000_000_900_000);
    expect(parseRobocopyBytes('2026/12/24 11:14:59 ERROR 2 (0x00000002) Accessing Source Directory C:\\sumiu\\')).toBeNull();
  });
});
