import path from 'node:path';
import { type SessionProcesses } from '../shared/sessionProcesses';
import { type Env } from './windowsFolders';
import { isParentOf, listWindowsProcesses, type WindowsProcess } from './windowsProcesses';

const GONE_LIMIT_MS = 5000;
/** Vários consoles saindo quase juntos dividem uma leitura só de processos. */
const HOSTS_DELAY_MS = 500;

interface Opening {
  readonly from: number;
  readonly to: number;
  readonly done: () => void;
}

function endProcess(pid: number): void {
  try {
    process.kill(pid);
  } catch {
    // Já saiu.
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** `roots` e tudo o que eles abriram, em qualquer nível. */
export function familyIn(processes: ReadonlyArray<WindowsProcess>, roots: ReadonlyArray<number>): number[] {
  const family = processes.filter((item) => roots.includes(item.ProcessId));
  for (const parent of family) {
    family.push(...processes.filter((item) => isParentOf(parent, item) && !family.includes(item)));
  }
  return family.map((item) => item.ProcessId);
}

/** Processos das sessões do serviço que está rodando este código. */
export function createWindowsSessionProcesses(env: Env): SessionProcesses {
  let openings: Opening[] = [];

  const endHosts = async (): Promise<void> => {
    const batch = openings;
    openings = [];
    const hosts = (await listWindowsProcesses(env).catch(() => [])).filter(
      ({ ParentProcessId, ExecutablePath }) => ParentProcessId === process.pid && path.win32.basename(ExecutablePath ?? '').toLowerCase() === 'conhost.exe'
    );
    for (const { from, to, done } of batch) {
      hosts.filter(({ Created }) => Created !== null && Created >= from && Created <= to).forEach(({ ProcessId }) => endProcess(ProcessId));
      done();
    }
  };

  return {
    familyOf: async (roots) => familyIn(await listWindowsProcesses(env), roots),
    end: async (pids) => {
      pids.forEach(endProcess);
      const deadline = Date.now() + GONE_LIMIT_MS;
      while (pids.some(isAlive) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
    endConsoleHost: (from, to) =>
      new Promise((done) => {
        openings.push({ from, to, done });
        if (openings.length === 1) {
          setTimeout(() => void endHosts(), HOSTS_DELAY_MS);
        }
      })
  };
}
