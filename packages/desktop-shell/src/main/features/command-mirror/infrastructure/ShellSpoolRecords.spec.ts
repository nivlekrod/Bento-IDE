import { describe, expect, it } from 'vitest';
import { parseShellSpool } from './ShellSpoolRecords';

const ID = '4009f594-754f-4b1e-8ada-ea59845b222e';
const line = (...fields: string[]): string => fields.map((field) => `${field}\0`).join('');

describe('parseShellSpool', () => {
  it('lê começo (fish sem hora, bash com hora) e fim, com comando de várias linhas', () => {
    const text = line('S', ID, '', '/proj', 'echo "a\nb"') + line('E', ID, '2', '36', '') + line('S', ID, '1798075453252', '/tmp', 'ls');
    expect(parseShellSpool(text)).toEqual([
      { kind: 'start', id: ID, startedAt: null, cwd: '/proj', command: 'echo "a\nb"' },
      { kind: 'end', id: ID, exitCode: 2, durationMs: 36 },
      { kind: 'start', id: ID, startedAt: 1798075453252, cwd: '/tmp', command: 'ls' }
    ]);
  });

  it('pasta do Windows vale como pasta absoluta', () => {
    const text = line('S', ID, '', 'C:\\Users\\Ana\\proj', 'dir') + line('S', ID, '', 'C:sem-barra', 'dir');
    expect(parseShellSpool(text)).toEqual([{ kind: 'start', id: ID, startedAt: null, cwd: 'C:\\Users\\Ana\\proj', command: 'dir' }]);
  });

  it('pula registro estranho e o último escrito pela metade', () => {
    const text = line('S', 'nao-e-uuid', '', '/p', 'ls') + line('S', ID, '', 'relativa', 'ls') + line('E', ID, 'x', '', '') + line('S', ID, '', '/p', '   ') + 'S\0' + ID + '\0\0/p\0meio';
    expect(parseShellSpool(text)).toEqual([]);
  });
});
