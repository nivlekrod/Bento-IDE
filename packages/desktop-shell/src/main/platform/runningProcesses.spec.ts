import { type ChildProcess, spawn } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { testProcessTrees, testRunningProcesses } from '@bento/test-support';
import { createRunningProcesses, splitCommandLine } from './runningProcesses';

describe('linha de comando do Windows em argumentos', () => {
  it('aspas juntam, barra invertida só escapa aspas, e argumento vazio conta', () => {
    expect(splitCommandLine('"C:\\Program Files\\nodejs\\node.exe" C:\\x\\cli.js  --a "b c"')).toEqual(['C:\\Program Files\\nodejs\\node.exe', 'C:\\x\\cli.js', '--a', 'b c']);
    expect(splitCommandLine('claude.exe --settings "{\\"a\\":\\"C:\\\\x\\"}" "" "D:\\pasta com fim\\\\" z')).toEqual(['claude.exe', '--settings', '{"a":"C:\\\\x"}', '', 'D:\\pasta com fim\\', 'z']);
    expect(splitCommandLine('')).toEqual([]);
  });
});

describe('processos em execução', () => {
  it('sistema que não responde vale como lista vazia: quem pergunta segue sem o aviso', async () => {
    expect(await createRunningProcesses('win32', { SystemRoot: 'C:\\nao-existe' }).list()).toEqual([]);
  });

  const opened: ChildProcess[] = [];
  afterEach(() => opened.splice(0).forEach((child) => child.pid && testProcessTrees.kill(child.pid)));

  it('mostra argumentos como foram passados, o executável e quem abriu', async () => {
    const mark = `bento-lista-${process.pid}`;
    const args = ['-e', 'setInterval(() => 0, 1000)', mark, 'com espaço e ação', 'aspas "dentro"', 'C:\\fim\\'];
    const child = spawn(process.execPath, args, { ...testProcessTrees.spawnOptions, stdio: 'ignore' });
    opened.push(child);
    await new Promise((resolve) => child.once('spawn', resolve));
    const found = (await testRunningProcesses.list()).find((item) => item.args.includes(mark));
    expect(found?.pid).toBe(child.pid);
    expect(found?.args.slice(1)).toEqual(args);
    expect((await found?.executable())?.toLowerCase()).toBe(process.execPath.toLowerCase());
    expect((await found?.parent())?.pid).toBe(process.pid);
  }, 20_000);
});
