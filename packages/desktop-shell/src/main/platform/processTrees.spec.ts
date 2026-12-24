import { type ChildProcess, spawn } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { isRunning, testProcessTrees, windowsOnly } from '@bento/test-support';
import { groupLeadersIn, topmostIn } from './processTrees';

const MARK = `bento-arvore-${process.pid}`;
const usesMark = (command: string): boolean => command.includes(MARK);
const opened: ChildProcess[] = [];

/** Processo que abre um filho e devolve o pid dele: `filho` segue as opções do Bento ou as do sistema. */
async function parentWithChild(options: object): Promise<{ parent: ChildProcess; child: number }> {
  const code = `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => 0, 1000)', '${MARK}'], ${JSON.stringify({ stdio: 'ignore', ...options })}); console.log(c.pid); setInterval(() => 0, 1000);`;
  const parent = spawn(process.execPath, ['-e', code, MARK], { ...testProcessTrees.spawnOptions, stdio: ['ignore', 'pipe', 'ignore'] });
  opened.push(parent);
  const child = Number(await new Promise((resolve) => parent.stdout?.once('data', (data) => resolve(String(data)))));
  return { parent, child };
}

async function gone(pid: number): Promise<boolean> {
  for (let tries = 0; tries < 50 && isRunning(pid); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return !isRunning(pid);
}

afterEach(() => opened.splice(0).forEach((parent) => parent.pid && testProcessTrees.kill(parent.pid)));

describe('processTrees', () => {
  it('Linux: o líder do grupo, uma vez só, e nunca o grupo 1', () => {
    const ps = ['  100   100 /chrome --perfil=/a b/aba', '  101   100 /chrome --type=renderer --perfil=/a b/aba', '  7   1 x --perfil=/a b/aba', '  300   300 /usr/bin/firefox', ''].join('\n');
    expect(groupLeadersIn(ps, (command) => command.includes('--perfil=/a b/'))).toEqual([100]);
  });

  it('Windows: o processo de cima de cada árvore; quem não mostra o comando fica de fora', () => {
    const list = [
      { ProcessId: 10, ParentProcessId: 4, CommandLine: 'chrome --perfil=1' },
      { ProcessId: 11, ParentProcessId: 10, CommandLine: 'chrome --type=gpu --perfil=1' },
      { ProcessId: 12, ParentProcessId: 11, CommandLine: 'chrome --type=x --perfil=1' },
      { ProcessId: 20, ParentProcessId: 4, CommandLine: 'chrome --perfil=2' },
      { ProcessId: 30, ParentProcessId: 4, CommandLine: null }
    ];
    expect(topmostIn(list, (command) => command.includes('--perfil='))).toEqual([10, 20]);
  });

  it('acha a árvore pelo comando e encerra o processo com o filho', async () => {
    const { parent, child } = await parentWithChild({});
    expect(await testProcessTrees.find(usesMark)).toEqual([parent.pid]);
    testProcessTrees.kill(parent.pid ?? 0);
    expect([await gone(parent.pid ?? 0), await gone(child)]).toEqual([true, true]);
  }, 20_000);

  it('pedir para sair também leva o filho; pid que já saiu não é erro', async () => {
    const { parent, child } = await parentWithChild({});
    testProcessTrees.terminate(parent.pid ?? 0);
    expect([await gone(parent.pid ?? 0), await gone(child)]).toEqual([true, true]);
    testProcessTrees.terminate(parent.pid ?? 0);
    testProcessTrees.kill(parent.pid ?? 0);
  }, 20_000);

  it('filho aberto sem ser líder de árvore também recebe o pedido para sair', async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => 0, 1000)', MARK], { stdio: 'ignore' });
    await new Promise((resolve) => child.once('spawn', resolve));
    testProcessTrees.endChild(child);
    expect(await gone(child.pid ?? 0)).toBe(true);
    testProcessTrees.endChild(child);
  }, 20_000);

  windowsOnly('o Windows encerra o filho junto com quem o abriu').it('app morto à força não deixa o filho para trás', async () => {
    const { parent, child } = await parentWithChild(testProcessTrees.spawnOptions);
    process.kill(parent.pid ?? 0, 'SIGKILL');
    expect(await gone(child)).toBe(true);
  }, 20_000);
});
