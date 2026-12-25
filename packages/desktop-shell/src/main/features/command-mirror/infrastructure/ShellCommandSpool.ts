import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { RUNNING_STATUS } from '@bento/core-domain';
import { type CommandHistoryStatus } from '../../../../shared/contracts/command-mirror-ipc';
import { renameWithRetry, whileHeld } from '../../../shared/heldFiles';
import { type CommandHistory } from './CommandHistory';
import { parseShellSpool, type ShellCommandEnd, type ShellCommandStart } from './ShellSpoolRecords';

/** Arquivo de um shell: `<sessão da aba>.<pid>`; o Bento renomeia para `.lendo-<n>` antes de ler. */
const SHELL_FILE = /^([A-Za-z0-9_-]{1,200})\.(\d{1,10})$/;
const CLAIMED_FILE = /^([A-Za-z0-9_-]{1,200})\.\d{1,10}\.lendo-(\d{19})$/;
/** Com o Bento fechado a fila cresce; acima disso o arquivo sai sem ler (o resto do histórico fica). */
const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Se o `fs.watch` falhar, a fila ainda é lida nesse ritmo. */
const FALLBACK_POLL_MS = 30_000;
const INTERRUPTED_CODE = 130;

export interface ShellCommandSpoolDeps {
  readonly directory: string;
  readonly history: Pick<CommandHistory, 'record' | 'entry'>;
  /** Aba dona da sessão tmux (terminal comum); null = aba fechada: o arquivo só sai. */
  readonly tabOfSession: (sessionName: string) => Promise<string | null>;
  readonly recorded: (tabId: string) => void;
  readonly now?: () => number;
}

function statusOf(exitCode: number): CommandHistoryStatus {
  if (exitCode === 0) {
    return 'ok';
  }
  return exitCode === INTERRUPTED_CODE ? 'interrompido' : 'erro';
}

/**
 * Leva os comandos do terminal comum (fila escrita pelos hooks do fish, do bash e do PowerShell) para o histórico
 * da aba (R71), com os mesmos segredos trocados, limites e 0600 do `CommandHistory`. Entram como
 * `rodando` e nunca com "Religar sozinho": depois de reiniciar, viram "desligado" e só voltam pelo
 * clique. A fila (texto cru) fica ao lado do endereço das sessões e cada arquivo sai logo depois de lido.
 */
export class ShellCommandSpool {
  private draining: Promise<void> = Promise.resolve();
  private watcher: fs.FSWatcher | null = null;
  private timer: NodeJS.Timeout | null = null;
  private claims = 0;

  public constructor(private readonly deps: ShellCommandSpoolDeps) {}

  public start(): void {
    try {
      this.watcher = fs.watch(this.deps.directory, () => void this.drain());
      this.watcher.on('error', () => undefined);
      this.watcher.unref();
    } catch {
      // Sem watch, a leitura periódica abaixo ainda leva os comandos.
    }
    this.timer = setInterval(() => void this.drain(), FALLBACK_POLL_MS);
    this.timer.unref();
    void this.drain();
  }

  public stop(): void {
    this.watcher?.close();
    this.watcher = null;
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.timer = null;
  }

  /** Lê o que chegou (uma leitura por vez; chamadas juntas esperam a mesma fila). */
  public drain(): Promise<void> {
    this.draining = this.draining.then(() => this.drainOnce()).catch(() => undefined);
    return this.draining;
  }

  private async drainOnce(): Promise<void> {
    const names = await fsp.readdir(this.deps.directory).catch(() => [] as string[]);
    for (const name of names.filter((item) => SHELL_FILE.test(item))) {
      this.claims = (this.claims + 1) % 10_000;
      // Ordem de leitura = ordem em que foi pego (o mesmo shell pode ter começo e fim em arquivos seguidos).
      const claimed = `${name}.lendo-${String(this.now()).padStart(15, '0')}${String(this.claims).padStart(4, '0')}`;
      await renameWithRetry(path.join(this.deps.directory, name), path.join(this.deps.directory, claimed)).catch(() => undefined);
    }
    const claimedFiles = (await fsp.readdir(this.deps.directory).catch(() => [] as string[]))
      .map((item) => ({ item, match: CLAIMED_FILE.exec(item) }))
      .filter((entry): entry is { item: string; match: RegExpExecArray } => entry.match !== null)
      .sort((left, right) => (left.match[2] ?? '').localeCompare(right.match[2] ?? ''));
    const touched = new Set<string>();
    const stuck = new Set<string>();
    for (const { item, match } of claimedFiles) {
      const session = match[1] ?? '';
      // Arquivo preso por outro programa fica para a próxima volta, com os seguintes da mesma sessão: o fim precisa do começo.
      if (!stuck.has(session) && !(await this.take(session, path.join(this.deps.directory, item), touched).catch(() => false))) {
        stuck.add(session);
      }
    }
    touched.forEach((tabId) => this.deps.recorded(tabId));
  }

  /** Leva um arquivo para o histórico e o apaga; ler de novo o que não deu para apagar grava os mesmos registros. */
  private async take(session: string, file: string, touched: Set<string>): Promise<true> {
    const tabId = await this.deps.tabOfSession(session);
    if (tabId && (await this.ingest(tabId, file))) {
      touched.add(tabId);
    }
    await whileHeld(() => fsp.rm(file, { force: true }));
    return true;
  }

  private async ingest(tabId: string, file: string): Promise<boolean> {
    const stat = await fsp.stat(file).catch(() => null);
    if (!stat || stat.size > MAX_FILE_BYTES) {
      return false;
    }
    let changed = false;
    for (const record of parseShellSpool(await whileHeld(() => fsp.readFile(file, 'utf8')))) {
      changed = (await (record.kind === 'start' ? this.begin(tabId, record) : this.finish(tabId, record))) || changed;
    }
    return changed;
  }

  private async begin(tabId: string, start: ShellCommandStart): Promise<boolean> {
    const startedAt = start.startedAt ?? this.now();
    const record = { startedAt, command: start.command, cwd: start.cwd, status: RUNNING_STATUS, exitCode: null, durationMs: 0, origin: 'terminal' } as const;
    await this.deps.history.record(tabId, record, '', start.id);
    return true;
  }

  /** Fim sem começo gravado (começo perdido) é ignorado. */
  private async finish(tabId: string, end: ShellCommandEnd): Promise<boolean> {
    const found = await this.deps.history.entry(tabId, end.id);
    if (!found) {
      return false;
    }
    const durationMs = end.durationMs ?? Math.max(0, this.now() - found.startedAt);
    const record = { startedAt: found.startedAt, command: found.command, cwd: found.cwd, status: statusOf(end.exitCode), exitCode: end.exitCode, durationMs, origin: 'terminal' } as const;
    await this.deps.history.record(tabId, record, '', end.id);
    return true;
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}
