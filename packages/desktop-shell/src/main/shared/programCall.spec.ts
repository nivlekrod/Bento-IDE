import { describe, expect, it } from 'vitest';
import { programCall } from './programCall';

describe('programCall', () => {
  it('executável abre direto, com os argumentos como vieram', () => {
    expect(programCall('/usr/bin/claude', ['-p', 'a "b"'])).toEqual({ program: '/usr/bin/claude', args: ['-p', 'a "b"'] });
    expect(programCall('C:\\x\\claude.exe', [])).toEqual({ program: 'C:\\x\\claude.exe', args: [] });
  });

  it('script instalado pelo npm abre pelo Node da máquina', () => {
    expect(programCall('C:\\npm\\cli.js', ['--version'])).toEqual({ program: 'node', args: ['C:\\npm\\cli.js', '--version'] });
  });
});
