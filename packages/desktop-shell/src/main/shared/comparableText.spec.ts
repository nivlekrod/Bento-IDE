import { describe, expect, it } from 'vitest';
import { comparableText } from './comparableText';

describe('comparableText', () => {
  it('CRLF e LF dão o mesmo texto, sem mexer nos acentos nem em \\r solto', () => {
    const unix = Buffer.from('ação\nfim\r\n'.replace('\r\n', '\n') + 'a\rb');
    expect(comparableText(Buffer.from('ação\r\nfim\r\na\rb')).equals(unix)).toBe(true);
    expect(comparableText(unix)).toBe(unix);
  });

  it('binário com os bytes de CRLF fica igual', () => {
    const png = Buffer.from([0x89, 0x50, 0x0d, 0x0a, 0x00, 0x0d, 0x0a]);
    expect(comparableText(png)).toBe(png);
  });
});
