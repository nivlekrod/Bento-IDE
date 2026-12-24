import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WINDOWS_MODULES_ONLY } from '../shared/powerShell';
import { type Env, windowsPowerShell } from './windowsFolders';

const execFileAsync = promisify(execFile);

export const LIST_LIMITS = { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024, timeout: 20_000, windowsHide: true } as const;

/** Linha do `Win32_Process`; comando e executável vêm null em processo de outro usuário ou do sistema. */
export interface WindowsProcess {
  readonly ProcessId: number;
  readonly ParentProcessId: number;
  readonly CommandLine: string | null;
  readonly ExecutablePath: string | null;
  /** RAM em uso, em bytes. */
  readonly WorkingSetSize: number;
  /** Quando abriu (ms desde a época); null nos do sistema. */
  readonly Created: number | null;
}

const FIELDS = 'ProcessId,ParentProcessId,CommandLine,ExecutablePath,WorkingSetSize';
const CREATED = "@{ n = 'Created'; e = { if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } } }";
// UTF-8 na saída: sem isso, pasta de usuário com acento chega trocada e não casa com a do Bento.
const LIST_SCRIPT =
  `${WINDOWS_MODULES_ONLY}; ` +
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); ' +
  `ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Property ${FIELDS},CreationDate | Select-Object ${FIELDS},${CREATED})`;

/** O pid de quem abriu pode já ser de outro programa: só vale se ele é mais antigo que o filho. */
export const isParentOf = (parent: WindowsProcess, child: WindowsProcess): boolean => parent.ProcessId === child.ParentProcessId && (parent.Created ?? 0) <= (child.Created ?? 0);

/** Todos os processos numa leitura só (cerca de 1 s: abre um PowerShell). */
export async function listWindowsProcesses(env: Env): Promise<WindowsProcess[]> {
  const { stdout } = await execFileAsync(windowsPowerShell(env), ['-NoProfile', '-NonInteractive', '-Command', LIST_SCRIPT], LIST_LIMITS);
  return JSON.parse(stdout) as WindowsProcess[];
}
