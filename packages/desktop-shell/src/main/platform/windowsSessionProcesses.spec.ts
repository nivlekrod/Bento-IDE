import { expect, it } from 'vitest';
import { familyIn } from './windowsSessionProcesses';
import { type WindowsProcess } from './windowsProcesses';

const item = (ProcessId: number, ParentProcessId: number, Created: number): WindowsProcess => ({ ProcessId, ParentProcessId, Created, CommandLine: '', ExecutablePath: null }) as WindowsProcess;

it('família: filhos em qualquer nível, sem quem só herdou um pid reaproveitado', () => {
  const all = [item(10, 1, 100), item(11, 10, 110), item(12, 11, 120), item(20, 1, 100), item(13, 10, 50)];
  expect(familyIn(all, [10])).toEqual([10, 11, 12]);
  expect(familyIn(all, [99])).toEqual([]);
});
