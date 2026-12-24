import { describe, expect, it } from 'vitest';
import { fileUri, isNativeAbsolute, uriPath } from './nativePaths.js';

describe('caminhos do sistema no formato do Theia', () => {
  it('Windows: drive minúsculo e barra normal; é o mesmo endereço que o Theia dá ao editor', () => {
    expect(uriPath('C:\\Users\\Zé\\a b.ts')).toBe('/c:/Users/Zé/a b.ts');
    expect(uriPath('D:/x/y')).toBe('/d:/x/y');
    expect(fileUri('C:\\Users\\Zé\\a b.ts').path.toString()).toBe('/c:/Users/Zé/a b.ts');
    expect(fileUri('C:\\x').toString()).toBe('file:///c%3A/x');
    const share = fileUri('\\\\servidor\\pasta\\a.ts');
    expect([share.authority, share.path.toString()]).toEqual(['servidor', '/pasta/a.ts']);
  });

  it('Linux: fica como está, inclusive com barra invertida no nome', () => {
    expect(uriPath('/home/dev/a\\b.ts')).toBe('/home/dev/a\\b.ts');
    expect(fileUri('/home/dev/a b.ts').toString()).toBe('file:///home/dev/a%20b.ts');
  });

  it('reconhece caminho inteiro dos dois sistemas', () => {
    expect(['/x', 'C:\\x', 'c:/x', '\\\\s\\p'].every(isNativeAbsolute)).toBe(true);
    expect(['x/y', 'C:x', '', 'src\\a.ts'].some(isNativeAbsolute)).toBe(false);
  });
});
