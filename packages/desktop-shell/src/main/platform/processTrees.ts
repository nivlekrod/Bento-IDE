import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { type ProcessTrees } from '../shared/processTrees';
import { type Env, windowsSystemProgram } from './windowsFolders';
import { LIST_LIMITS, listWindowsProcesses, type WindowsProcess } from './windowsProcesses';

const execFileAsync = promisify(execFile);

/** Líder de cada grupo com um comando que serve (saída de `ps -eo pid=,pgid=,args=`). */
export function groupLeadersIn(psOutput: string, matches: (command: string) => boolean): number[] {
  const leaders = new Set<number>();
  for (const line of psOutput.split('\n')) {
    const [, group, command] = /^\s*\d+\s+(\d+)\s+(.*)$/.exec(line) ?? [];
    if (Number(group) > 1 && matches(command ?? '')) {
      leaders.add(Number(group));
    }
  }
  return [...leaders];
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // grupo já saiu
  }
}

/** Linux: cada processo aberto lidera um grupo, e o sinal vai para o grupo inteiro. */
const linuxProcessTrees: ProcessTrees = {
  spawnOptions: { detached: true },
  outlivesApp: true,
  find: async (matches) => groupLeadersIn((await execFileAsync('/bin/ps', ['-eo', 'pid=,pgid=,args='], LIST_LIMITS)).stdout, matches),
  terminate: (pid) => signalGroup(pid, 'SIGTERM'),
  endChild: (child) => void child.kill('SIGTERM'),
  kill: (pid) => signalGroup(pid, 'SIGKILL')
};

/** Entre os que servem, os que não foram abertos por outro que também serve. */
export function topmostIn(processes: ReadonlyArray<Pick<WindowsProcess, 'ProcessId' | 'ParentProcessId' | 'CommandLine'>>, matches: (command: string) => boolean): number[] {
  const matched = processes.filter((item) => item.CommandLine !== null && matches(item.CommandLine));
  const ids = new Set(matched.map((item) => item.ProcessId));
  return matched.filter((item) => !ids.has(item.ParentProcessId)).map((item) => item.ProcessId);
}

/**
 * Windows: não há grupo de processos. Sem `detached`, o filho entra no job do Bento e o sistema o
 * encerra até quando o app morre à força; `taskkill /T` leva a árvore. Os programas saem da pasta do
 * sistema, nunca do PATH.
 */
function windowsProcessTrees(env: Env): ProcessTrees {
  const taskkill = windowsSystemProgram(env, 'taskkill.exe');
  const killArgs = (pid: number): string[] => ['/PID', String(pid), '/T', '/F'];
  // Pid que já saiu devolve erro: nada a fazer.
  const terminate = (pid: number): void => void execFile(taskkill, killArgs(pid), { windowsHide: true }, () => undefined);
  return {
    spawnOptions: { detached: false, windowsHide: true },
    outlivesApp: false,
    find: async (matches) => topmostIn(await listWindowsProcesses(env), matches),
    terminate,
    endChild: (child) => {
      if (child.pid !== undefined && child.exitCode === null) {
        terminate(child.pid);
      }
    },
    kill: (pid) => void spawnSync(taskkill, killArgs(pid), { stdio: 'ignore', timeout: 5000, windowsHide: true })
  };
}

export function createProcessTrees(platform: NodeJS.Platform, env: Env): ProcessTrees {
  return platform === 'win32' ? windowsProcessTrees(env) : linuxProcessTrees;
}
