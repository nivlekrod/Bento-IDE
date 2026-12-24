import { execFile, spawnSync } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { type ProcessTrees } from '../shared/processTrees';

const execFileAsync = promisify(execFile);
const LIST_LIMITS = { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024, timeout: 20_000, windowsHide: true } as const;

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
  find: async (matches) => groupLeadersIn((await execFileAsync('/bin/ps', ['-eo', 'pid=,pgid=,args='], LIST_LIMITS)).stdout, matches),
  terminate: (pid) => signalGroup(pid, 'SIGTERM'),
  kill: (pid) => signalGroup(pid, 'SIGKILL')
};

interface WindowsProcess {
  readonly ProcessId: number;
  readonly ParentProcessId: number;
  /** null: processo de outro usuário ou do sistema. */
  readonly CommandLine: string | null;
}

/** Entre os que servem, os que não foram abertos por outro que também serve. */
export function topmostIn(processes: ReadonlyArray<WindowsProcess>, matches: (command: string) => boolean): number[] {
  const matched = processes.filter((item) => item.CommandLine !== null && matches(item.CommandLine));
  const ids = new Set(matched.map((item) => item.ProcessId));
  return matched.filter((item) => !ids.has(item.ParentProcessId)).map((item) => item.ProcessId);
}

// UTF-8 na saída: sem isso, pasta de usuário com acento chega trocada e não casa com a do Bento.
const LIST_SCRIPT =
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); ' +
  'ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CommandLine | Select-Object ProcessId,ParentProcessId,CommandLine)';

/**
 * Windows: não há grupo de processos. Sem `detached`, o filho entra no job do Bento e o sistema o
 * encerra até quando o app morre à força; `taskkill /T` leva a árvore. Os programas saem da pasta do
 * sistema, nunca do PATH.
 */
function windowsProcessTrees(systemRoot: string): ProcessTrees {
  const system = path.win32.join(systemRoot, 'System32');
  const taskkill = path.win32.join(system, 'taskkill.exe');
  const powershell = path.win32.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const killArgs = (pid: number): string[] => ['/PID', String(pid), '/T', '/F'];
  return {
    spawnOptions: { detached: false, windowsHide: true },
    find: async (matches) => {
      const { stdout } = await execFileAsync(powershell, ['-NoProfile', '-NonInteractive', '-Command', LIST_SCRIPT], LIST_LIMITS);
      return topmostIn(JSON.parse(stdout) as WindowsProcess[], matches);
    },
    // Pid que já saiu devolve erro: nada a fazer.
    terminate: (pid) => void execFile(taskkill, killArgs(pid), { windowsHide: true }, () => undefined),
    kill: (pid) => void spawnSync(taskkill, killArgs(pid), { stdio: 'ignore', timeout: 5000, windowsHide: true })
  };
}

export function createProcessTrees(platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>): ProcessTrees {
  return platform === 'win32' ? windowsProcessTrees(env['SystemRoot'] ?? env['SYSTEMROOT'] ?? 'C:\\Windows') : linuxProcessTrees;
}
