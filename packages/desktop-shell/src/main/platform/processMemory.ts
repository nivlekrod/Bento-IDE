import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { type ProcessMemory, type ProcessRow } from '../shared/processMemory';
import { splitCommandLine } from './runningProcesses';
import { type Env } from './windowsFolders';
import { isParentOf, listWindowsProcesses, type WindowsProcess } from './windowsProcesses';

const execFileAsync = promisify(execFile);

/** Saída de `ps -eo pid=,ppid=,rss=,comm=` (rss em KiB). */
export function parseProcessRows(output: string): ProcessRow[] {
  return output.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), rssBytes: Number(match[3]) * 1024, comm: (match[4] ?? '').trim() }] : [];
  });
}

const linuxProcessMemory: ProcessMemory = {
  list: async () => {
    const { stdout } = await execFileAsync('/bin/ps', ['-eo', 'pid=,ppid=,rss=,comm='], { maxBuffer: 8 * 1024 * 1024, windowsHide: true }).catch(() => ({ stdout: '' }));
    return parseProcessRows(stdout);
  },
  argsOf: async (pid) => (await fs.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')).split('\0')
};

/** O pid de quem abriu pode já ser de outro programa: aí o processo fica sem pai, e não na conta de outro. */
export function windowsProcessRows(processes: ReadonlyArray<WindowsProcess>): ProcessRow[] {
  const byPid = new Map(processes.map((item) => [item.ProcessId, item]));
  return processes.map((item) => {
    const parent = byPid.get(item.ParentProcessId);
    return {
      pid: item.ProcessId,
      ppid: parent && isParentOf(parent, item) ? parent.ProcessId : 0,
      rssBytes: item.WorkingSetSize,
      comm: path.win32.basename(item.ExecutablePath ?? '')
    };
  });
}

function windowsProcessMemory(env: Env): ProcessMemory {
  let last: ReadonlyArray<WindowsProcess> = [];
  return {
    list: async () => {
      last = await listWindowsProcesses(env).catch(() => []);
      return windowsProcessRows(last);
    },
    argsOf: async (pid) => splitCommandLine(last.find((item) => item.ProcessId === pid)?.CommandLine ?? '')
  };
}

export function createProcessMemory(platform: NodeJS.Platform, env: Env): ProcessMemory {
  return platform === 'win32' ? windowsProcessMemory(env) : linuxProcessMemory;
}
