import { execFile } from 'node:child_process';
import path from 'node:path';

/** Processo como o `ps -eo pid=,ppid=,pgid=,args=` mostra. */
export interface PsProcess {
  readonly pid: number;
  readonly ppid: number;
  readonly pgid: number;
  readonly args: string;
}

export function parsePs(output: string): PsProcess[] {
  const processes: PsProcess[] = [];
  for (const line of output.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (match) {
      processes.push({ pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), args: (match[4] ?? '').trim() });
    }
  }
  return processes;
}

/** Montagem do AppImage do Bento: `<tmp>/.mount_Bento-XXXX`. */
const APPIMAGE_MOUNT = /^(\S*\/\.mount_Bento[^/\s]*)\//;

/**
 * Backend do Theia do Bento: `<runtime> <entrada> --hostname=127.0.0.1 --port=N`, com a entrada no
 * `resources/theia` de uma montagem do AppImage do Bento (e o runtime na mesma montagem) ou no app do
 * Theia deste Bento (dev). Nada mais casa: nunca toca em processo que não é do Bento (R78).
 */
export function isBentoTheiaBackend(args: string, ownTheiaDir: string): boolean {
  const [command = '', entry = '', ...rest] = args.split(/\s+/);
  if (!rest.includes('--hostname=127.0.0.1') || !rest.some((arg) => /^--port=\d+$/.test(arg))) {
    return false;
  }
  const mount = APPIMAGE_MOUNT.exec(entry)?.[1];
  if (mount) {
    return entry === `${mount}/resources/theia/lib/backend/main.js` && command.startsWith(`${mount}/`);
  }
  const own = ['src-gen', 'lib'].map((dir) => path.posix.join(ownTheiaDir, dir, 'backend', 'main.js'));
  return own.includes(entry);
}

/** Órfão: o pai morreu e o processo foi adotado pelo init (PPID 1) ou pelo `systemd --user` da sessão. */
function isOrphan(proc: PsProcess, byPid: ReadonlyMap<number, PsProcess>): boolean {
  if (proc.ppid === 1) {
    return true;
  }
  const parent = byPid.get(proc.ppid)?.args ?? '';
  return /^(\S*\/)?systemd --user\b/.test(parent);
}

export interface OrphanFilter {
  readonly ownTheiaDir: string;
  /** Backend deste Bento (nunca entra), além do próprio processo. */
  readonly keepPids: ReadonlyArray<number>;
}

/** Grupos (pgid) dos backends do Theia do Bento que ficaram órfãos. Só líder do próprio grupo (spawn `detached`). */
export function orphanTheiaGroups(psOutput: string, filter: OrphanFilter): number[] {
  const processes = parsePs(psOutput);
  const byPid = new Map(processes.map((proc) => [proc.pid, proc]));
  const keep = new Set([process.pid, ...filter.keepPids]);
  return processes
    .filter((proc) => proc.pgid === proc.pid && proc.pid > 1 && !keep.has(proc.pid))
    .filter((proc) => isOrphan(proc, byPid) && isBentoTheiaBackend(proc.args, filter.ownTheiaDir))
    .map((proc) => proc.pid);
}

export interface OrphanReaperDeps extends OrphanFilter {
  /** Uma leitura do `ps` para todos os processos. */
  readonly listProcesses?: () => Promise<string>;
  readonly killGroup?: (pgid: number) => void;
}

function readPs(): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('ps', ['-eo', 'pid=,ppid=,pgid=,args='], { timeout: 5000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout)
    );
  });
}

function sigkillGroup(pgid: number): void {
  try {
    process.kill(-pgid, 'SIGKILL');
  } catch {
    // ESRCH: o grupo já saiu.
  }
}

/**
 * Na abertura, antes de subir o Theia: encerra (com o grupo: ipc-bootstrap e plugin-hosts) os backends
 * do Theia de um Bento anterior que ficaram vivos sem o app. Devolve quantos grupos encerrou.
 */
export async function reapOrphanTheiaBackends(deps: OrphanReaperDeps): Promise<number> {
  const groups = orphanTheiaGroups(await (deps.listProcesses ?? readPs)(), deps);
  groups.forEach(deps.killGroup ?? sigkillGroup);
  return groups.length;
}
