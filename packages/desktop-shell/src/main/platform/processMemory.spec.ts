import { describe, expect, it } from 'vitest';
import { testProcessMemory } from '@bento/test-support';
import { parseProcessRows, windowsProcessRows } from './processMemory';

describe('RAM dos processos', () => {
  it('lê o ps (rss em KiB) e pula linha estranha', () => {
    expect(parseProcessRows('  10     1  1000 tmux: server\n  11    10   500 fish\nlixo\n')).toEqual([
      { pid: 10, ppid: 1, rssBytes: 1000 * 1024, comm: 'tmux: server' },
      { pid: 11, ppid: 10, rssBytes: 500 * 1024, comm: 'fish' }
    ]);
  });

  it('no Windows, pai mais novo que o filho é outro programa com o pid reaproveitado', () => {
    const base = { CommandLine: null, ExecutablePath: 'C:\\x\\a.exe', WorkingSetSize: 7 };
    const rows = windowsProcessRows([
      { ...base, ProcessId: 1, ParentProcessId: 0, Created: 100 },
      { ...base, ProcessId: 2, ParentProcessId: 1, Created: 200 },
      { ...base, ProcessId: 3, ParentProcessId: 1, Created: 50 }
    ]);
    expect(rows.map(({ pid, ppid }) => [pid, ppid])).toEqual([[1, 0], [2, 1], [3, 0]]);
    expect(rows[0]).toMatchObject({ rssBytes: 7, comm: 'a.exe' });
  });

  it('na máquina de verdade: este processo aparece com a RAM e os argumentos dele', async () => {
    const own = (await testProcessMemory.list()).find((row) => row.pid === process.pid);
    expect(own?.rssBytes).toBeGreaterThan(10 * 1024 * 1024);
    expect((await testProcessMemory.argsOf(process.pid)).join(' ')).toMatch(/node|vitest/i);
  });
});
