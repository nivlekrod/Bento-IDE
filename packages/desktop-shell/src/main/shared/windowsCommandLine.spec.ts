import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { windowsOnly } from '@bento/test-support';
import { splitCommandLine } from '../platform/runningProcesses';
import { windowsCommandLine } from './windowsCommandLine';

const TRICKY = ['simples', '', 'com espaço', 'aspas "no meio"', '"tudo entre aspas"', 'C:\\pasta com espaço\\', 'barra\\"aspas', '\\\\servidor\\pasta', "it's $HOME `x` %PATH% & | > ^ !", '{"a":"b\\\\c"}', 'duas\nlinhas', 'ação ✓'];

describe('windowsCommandLine', () => {
  it('quem lê a linha recebe os mesmos argumentos', () => {
    expect(splitCommandLine(windowsCommandLine(TRICKY))).toEqual(TRICKY);
  });

  windowsOnly('linha de comando de verdade do Windows').it('um programa de verdade recebe os mesmos argumentos', () => {
    const line = windowsCommandLine(['-e', 'console.log(JSON.stringify(process.argv.slice(1)))', '--', ...TRICKY]);
    const { stdout } = spawnSync(process.execPath, [line], { encoding: 'utf8', argv0: 'node', windowsVerbatimArguments: true, windowsHide: true });
    expect(JSON.parse(stdout)).toEqual(TRICKY);
  });
});
