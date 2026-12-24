import fs from 'node:fs/promises';
import path from 'node:path';
import { type RunningProcess, type RunningProcesses } from '../shared/runningProcesses';
import { type Env } from './windowsFolders';
import { isParentOf, listWindowsProcesses, type WindowsProcess } from './windowsProcesses';

const PROC = '/proc';

async function linuxProcess(pid: string): Promise<RunningProcess> {
  const raw = await fs.readFile(path.join(PROC, pid, 'cmdline'), 'utf8').catch(() => '');
  return {
    pid: Number(pid),
    args: raw.split('\0').filter((arg) => arg.length > 0),
    parent: async () => {
      const status = await fs.readFile(path.join(PROC, pid, 'status'), 'utf8').catch(() => '');
      const parent = /^PPid:\s+(\d+)$/m.exec(status)?.[1];
      return parent ? linuxProcess(parent) : null;
    },
    executable: () => fs.readlink(path.join(PROC, pid, 'exe')).catch(() => null)
  };
}

const linuxProcesses: RunningProcesses = {
  list: async () => {
    const pids = (await fs.readdir(PROC).catch(() => [])).filter((name) => /^\d+$/.test(name));
    return Promise.all(pids.map(linuxProcess));
  }
};

/** Barras antes de aspas, barras soltas, espaço e texto comum: o Windows guarda uma linha só, não uma lista. */
const PIECES = /(\\*)"|\\+|\s+|[^\s"\\]+/g;

/** Argumentos de uma linha de comando do Windows, pelas regras com que os programas a leem. */
export function splitCommandLine(line: string): string[] {
  const args: Array<string | null> = [null];
  const add = (text: string): void => void args.push((args.pop() ?? '') + text);
  let quoted = false;
  for (const [piece, slashes] of line.matchAll(PIECES)) {
    if (slashes !== undefined) {
      // Cada par de barras antes das aspas vale uma; a que sobra faz das aspas um caractere comum.
      const escaped = slashes.length % 2 === 1;
      add('\\'.repeat(slashes.length >> 1) + (escaped ? '"' : ''));
      quoted = quoted !== !escaped;
    } else if (quoted || piece.trim() !== '') {
      add(piece);
    } else {
      args.push(null);
    }
  }
  return args.filter((arg): arg is string => arg !== null);
}

function windowsSnapshot(processes: ReadonlyArray<WindowsProcess>): RunningProcess[] {
  const byPid = new Map(processes.map((item) => [item.ProcessId, item]));
  const view = (item: WindowsProcess): RunningProcess => ({
    pid: item.ProcessId,
    args: splitCommandLine(item.CommandLine ?? ''),
    parent: async () => {
      const parent = byPid.get(item.ParentProcessId);
      return parent && isParentOf(parent, item) ? view(parent) : null;
    },
    executable: async () => item.ExecutablePath
  });
  return processes.map(view);
}

/** A leitura custa cerca de 1 s: perguntas quase juntas (portas, avisos) dividem a mesma. */
const SNAPSHOT_MS = 1000;

function windowsProcesses(env: Env): RunningProcesses {
  let last: { readonly at: number; readonly processes: Promise<RunningProcess[]> } | null = null;
  return {
    list: () => {
      if (!last || Date.now() - last.at > SNAPSHOT_MS) {
        last = { at: Date.now(), processes: listWindowsProcesses(env).then(windowsSnapshot, () => []) };
      }
      return last.processes;
    }
  };
}

export function createRunningProcesses(platform: NodeJS.Platform, env: Env): RunningProcesses {
  return platform === 'win32' ? windowsProcesses(env) : linuxProcesses;
}
