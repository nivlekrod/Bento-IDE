import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { canAutoRestart, RUNNING_STATUS } from '@bento/core-domain';
import { type CommandHistoryEntryDto, type CommandHistoryStatus } from '../../../../shared/contracts/command-mirror-ipc';
import { readIfExists, whileHeld } from '../../../shared/heldFiles';

/** Saída guardada por comando: o fim, que é onde fica o erro. */
const MAX_OUTPUT_BYTES = 200 * 1024;
/** Tudo o que a aba guarda; acima disso o comando mais antigo sai primeiro. */
const MAX_TAB_BYTES = 20 * 1024 * 1024;
/** Comandos por aba (o terminal comum grava cada linha, quase sem saída); acima disso o mais antigo sai. */
const MAX_TAB_ENTRIES = 500;
const TAB_ID = /^[A-Za-z0-9_-]{1,100}$/;
const ENTRY_ID = /^[a-f0-9-]{36}$/;
const LIST_FILE = 'comandos.jsonl';

export type CommandRecord = Omit<CommandHistoryEntryDto, 'id' | 'truncated' | 'autoRestartAllowed'>;

/** Começo de um comando: entra na lista já como `rodando` (o fim troca o mesmo registro). */
export interface CommandStart {
  readonly startedAt: number;
  readonly command: string;
  readonly cwd: string;
  readonly autoRestart?: boolean;
}

export interface CommandHistoryDeps {
  /** `<config do Bento>/command-history` (pasta 0700; arquivos 0600). */
  readonly root: string;
  /** Troca os valores de `<aba>/.bento/segredos.env` por `<segredo:CHAVE>` antes de gravar. */
  readonly scrub: (tabId: string, text: string) => Promise<string>;
  readonly maxOutputBytes?: number;
  readonly maxTabBytes?: number;
  readonly maxTabEntries?: number;
}

/**
 * Histórico dos comandos que o Claude rodou numa aba (o mesmo evento do espelho, nunca lido do
 * terminal). Fica fora do projeto e só na máquina; fechar a aba apaga tudo dela.
 */
export class CommandHistory {
  private writes: Promise<void> = Promise.resolve();

  public constructor(private readonly deps: CommandHistoryDeps) {}

  /**
   * Grava um comando que terminou; com `entryId` (do `begin`), troca o mesmo registro. Falha aqui
   * nunca chega ao comando nem ao terminal.
   */
  public record(tabId: string, record: CommandRecord, output: string, entryId?: string): Promise<void> {
    return this.enqueue(() => this.write(tabId, record, output, entryId));
  }

  /** Comando começou: entra como `rodando` e devolve o id (o fim usa o mesmo). */
  public async begin(tabId: string, start: CommandStart): Promise<string> {
    const id = crypto.randomUUID();
    const record: CommandRecord = { ...start, status: RUNNING_STATUS, exitCode: null, durationMs: 0, autoRestart: start.autoRestart === true && canAutoRestart(start.command) };
    await this.enqueue(() => this.write(tabId, record, '', id));
    return id;
  }

  /** Do mais novo para o mais antigo; diz em cada um se "Religar sozinho" é aceito. */
  public async list(tabId: string): Promise<CommandHistoryEntryDto[]> {
    const dir = this.dirOf(tabId);
    const entries = dir ? (await this.readEntries(dir)).reverse() : [];
    return entries.map((entry) => ({ ...entry, autoRestartAllowed: canAutoRestart(entry.command) }));
  }

  public async entry(tabId: string, entryId: string): Promise<CommandHistoryEntryDto | null> {
    return (await this.list(tabId)).find((entry) => entry.id === entryId) ?? null;
  }

  /** Troca o status de vários registros (rodando → desligado na abertura depois de reiniciar). */
  public settle(tabId: string, entryIds: ReadonlyArray<string>, status: string): Promise<void> {
    const ids = new Set(entryIds);
    return this.mutate(tabId, (entry) => (ids.has(entry.id) ? { ...entry, status: status as CommandHistoryStatus } : entry));
  }

  /** "Religar sozinho": marcar é recusado (false) quando `canAutoRestart` recusa o comando. */
  public async setAutoRestart(tabId: string, entryId: string, on: boolean): Promise<boolean> {
    const found = await this.entry(tabId, entryId);
    if (!found || (on && !canAutoRestart(found.command))) {
      return false;
    }
    await this.mutate(tabId, (entry) => (entry.id === entryId ? { ...entry, autoRestart: on } : entry));
    return true;
  }

  public async output(tabId: string, entryId: string): Promise<string | null> {
    const dir = this.dirOf(tabId);
    if (!dir || !ENTRY_ID.test(entryId)) {
      return null;
    }
    return fs.readFile(path.join(dir, `${entryId}.log`), 'utf8').catch(() => null);
  }

  /** Aba fechada: o histórico dela sai inteiro. */
  public async remove(tabId: string): Promise<void> {
    await this.writes;
    const dir = this.dirOf(tabId);
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  /** Na abertura do app: apaga o histórico de abas que não existem mais. */
  public async pruneExcept(openTabIds: ReadonlySet<string>): Promise<number> {
    const names = await fs.readdir(this.deps.root).catch(() => [] as string[]);
    const gone = names.filter((name) => !openTabIds.has(name));
    for (const name of gone) {
      await fs.rm(path.join(this.deps.root, name), { recursive: true, force: true });
    }
    return gone.length;
  }

  private dirOf(tabId: string): string | null {
    return TAB_ID.test(tabId) ? path.join(this.deps.root, tabId) : null;
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.writes = this.writes.then(task).catch(() => undefined);
    return this.writes;
  }

  private mutate(tabId: string, change: (entry: CommandHistoryEntryDto) => CommandHistoryEntryDto): Promise<void> {
    return this.enqueue(async () => {
      const dir = this.dirOf(tabId);
      if (dir) {
        await this.rewrite(dir, (await this.readEntries(dir)).map(change));
      }
    });
  }

  private async write(tabId: string, record: CommandRecord, output: string, entryId: string | undefined): Promise<void> {
    const dir = this.dirOf(tabId);
    if (!dir) {
      return;
    }
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const max = this.deps.maxOutputBytes ?? MAX_OUTPUT_BYTES;
    const bytes = Buffer.from(await this.deps.scrub(tabId, output), 'utf8');
    const kept = bytes.length > max ? bytes.subarray(bytes.length - max) : bytes;
    const entries = await this.readEntries(dir);
    const previous = entries.find((entry) => entry.id === entryId);
    const entry: CommandHistoryEntryDto = {
      ...record,
      command: await this.deps.scrub(tabId, record.command),
      id: entryId !== undefined && ENTRY_ID.test(entryId) ? entryId : crypto.randomUUID(),
      truncated: bytes.length > max,
      // A marca vem do começo (ou da pessoa enquanto rodava); o fim não a apaga.
      autoRestart: (previous?.autoRestart ?? record.autoRestart) === true
    };
    await whileHeld(() => fs.writeFile(path.join(dir, `${entry.id}.log`), kept, { mode: 0o600 }));
    if (previous) {
      await this.rewrite(dir, entries.map((item) => (item.id === entry.id ? entry : item)));
    } else {
      await whileHeld(() => fs.appendFile(path.join(dir, LIST_FILE), `${JSON.stringify(entry)}\n`, { mode: 0o600 }));
    }
    await this.enforceTabLimit(dir);
  }

  private async rewrite(dir: string, entries: ReadonlyArray<CommandHistoryEntryDto>): Promise<void> {
    const text = entries.map((entry) => `${JSON.stringify(entry)}\n`).join('');
    await whileHeld(() => fs.writeFile(path.join(dir, LIST_FILE), text, { mode: 0o600 }));
  }

  /** Acima do limite da aba (bytes ou quantidade), tira os comandos mais antigos (lista e saída). */
  private async enforceTabLimit(dir: string): Promise<void> {
    const entries = await this.readEntries(dir);
    const sizes = await Promise.all(entries.map(async (entry) => (await fs.stat(path.join(dir, `${entry.id}.log`)).catch(() => null))?.size ?? 0));
    let total = sizes.reduce((sum, size) => sum + size, 0);
    let drop = 0;
    const maxEntries = this.deps.maxTabEntries ?? MAX_TAB_ENTRIES;
    while ((total > (this.deps.maxTabBytes ?? MAX_TAB_BYTES) || entries.length - drop > maxEntries) && drop < entries.length - 1) {
      total -= sizes[drop] ?? 0;
      drop += 1;
    }
    if (drop === 0) {
      return;
    }
    for (const entry of entries.slice(0, drop)) {
      await fs.rm(path.join(dir, `${entry.id}.log`), { force: true });
    }
    await this.rewrite(dir, entries.slice(drop));
  }

  private async readEntries(dir: string): Promise<CommandHistoryEntryDto[]> {
    const text = (await readIfExists(path.join(dir, LIST_FILE))) ?? '';
    return text.split('\n').flatMap((line) => {
      try {
        const parsed = JSON.parse(line) as CommandHistoryEntryDto;
        return typeof parsed.id === 'string' && ENTRY_ID.test(parsed.id) ? [parsed] : [];
      } catch {
        return [];
      }
    });
  }
}
