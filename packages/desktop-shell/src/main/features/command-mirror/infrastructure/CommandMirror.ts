import path from 'node:path';
import {
  commandSessionsOverLimit,
  commandTitle,
  isCommandSessionOf,
  isReadOnlyCommand,
  type TerminalSessionGateway,
  type ToolsSettingsDto
} from '@bento/core-domain';
import { type CommandMirrorSessionDto } from '../../../../shared/contracts/command-mirror-ipc';
import { type CommandHookEvent, parseCommandHookEvent } from './CommandHookEvent';
import { type ClaudeTaskOutputs, ownersOf } from './ClaudeTaskOutputs';
import { type CommandRecord, type CommandStart } from './CommandHistory';
import { CommandNumbers } from './CommandNumbers';
import { MirrorRun, type MirrorTab } from './MirrorRun';

const POLL_MS = 150;
/** Pedido de permissão esquecido: o comando que nunca rodou deixa de ser procurado. */
const WAIT_LIMIT_MS = 30 * 60_000;

export interface CommandMirrorDeps {
  readonly settings: () => Promise<ToolsSettingsDto>;
  readonly tabOf: (tabId: string) => Promise<MirrorTab | null>;
  readonly outputs: ClaudeTaskOutputs;
  readonly terminals: Pick<TerminalSessionGateway, 'ensureSession' | 'killSession' | 'listSessions'>;
  /** Pasta 0700 dos arquivos de espelho (some com o comando). */
  readonly directory: string;
  /** Avisa a view da aba que um terminal novo abriu. */
  readonly opened: (tabId: string, session: CommandMirrorSessionDto) => void;
  /** Avisa a view da aba que um terminal fechou pelo main (limite por aba, hibernação). */
  readonly closed?: (tabId: string, sessionName: string) => void;
  /** Histórico da aba (painel "Comandos"): entra como `rodando` no começo, o fim troca o mesmo registro. */
  readonly history?: {
    begin(tabId: string, start: CommandStart): Promise<string>;
    record(tabId: string, record: CommandRecord, output: string, entryId?: string): Promise<void>;
  };
  /** `recorded` avisa a view para atualizar a lista. */
  readonly recorded?: (tabId: string) => void;
  /** Terminais de comando por aba (padrão `COMMAND_SESSION_LIMIT`). */
  readonly limit?: number;
  readonly now?: () => number;
}

interface Waiting {
  readonly tabId: string;
  readonly event: CommandHookEvent;
  readonly since: number;
  /** Comando só de leitura: concorre pelo arquivo, mas não abre terminal. */
  readonly silent: boolean;
}

/**
 * Espelho ao vivo dos comandos do Claude: cada comando abre um terminal no Code, na pasta onde
 * roda, com a saída que o próprio Claude grava. Nada no comando muda; falha aqui só deixa de espelhar.
 */
export class CommandMirror {
  private readonly waiting = new Map<string, Waiting>();
  private readonly runs = new Map<string, MirrorRun>();
  private readonly taken = new Set<string>();
  private readonly titles = new Map<string, string>();
  /** Numeração dos terminais da aba, compartilhada com "Rodar de novo" (`CommandRerun`). */
  public readonly numbers: CommandNumbers;
  /** Fim que chegou enquanto o terminal do comando ainda abria. */
  private readonly earlyEnds = new Map<string, CommandHookEvent>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private events: Promise<void> = Promise.resolve();

  public constructor(private readonly deps: CommandMirrorDeps) {
    this.numbers = new CommandNumbers(deps.terminals);
  }

  /** Corpo do hook; nunca lança (o hook já respondeu). */
  public handle(tabId: string, raw: unknown): void {
    const event = parseCommandHookEvent(raw);
    if (event) {
      // Em ordem de chegada: o fim de um comando nunca é tratado antes do começo dele.
      this.events = this.events.then(() => this.dispatch(tabId, event)).catch(() => undefined);
    }
  }

  /** Terminais de comando abertos da aba (a view reaparece depois de hibernar ou recarregar). */
  public async list(tabId: string): Promise<CommandMirrorSessionDto[]> {
    const tab = await this.deps.tabOf(tabId);
    if (!tab) {
      return [];
    }
    const names = (await this.deps.terminals.listSessions()).filter((name) => isCommandSessionOf(tab.tmuxSessionName, name));
    return names.map((sessionName) => ({ sessionName, title: this.titles.get(sessionName) ?? 'comando' }));
  }

  /** Fecha um terminal de comando da aba (ou todos, sem nome). */
  public async close(tabId: string, sessionName: string | null): Promise<number> {
    const targets = (await this.list(tabId)).map((session) => session.sessionName).filter((name) => sessionName === null || name === sessionName);
    for (const name of targets) {
      await this.closeSession(name);
    }
    return targets.length;
  }

  private async closeSession(name: string): Promise<void> {
    await this.runs.get(name)?.discard();
    this.runs.delete(name);
    this.titles.delete(name);
    await this.deps.terminals.killSession(name);
  }

  /** Passou de 10 terminais na aba: os mais antigos (terminados primeiro) fecham e somem da view. */
  private async trim(tabId: string, tabSessionName: string): Promise<void> {
    const over = commandSessionsOverLimit(tabSessionName, await this.deps.terminals.listSessions(), new Set(this.runs.keys()), this.deps.limit);
    for (const name of over) {
      await this.closeSession(name);
      this.deps.closed?.(tabId, name);
    }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private async dispatch(tabId: string, event: CommandHookEvent): Promise<void> {
    if (event.phase === 'start') {
      await this.onStart(tabId, event);
      return;
    }
    await this.onEnd(tabId, event);
  }

  private async onStart(tabId: string, event: CommandHookEvent): Promise<void> {
    const settings = await this.deps.settings();
    if (!settings.commandMirror) {
      return;
    }
    const silent = !settings.mirrorReadOnlyCommands && isReadOnlyCommand(event.command);
    this.waiting.set(event.toolUseId, { tabId, event, since: this.now(), silent });
    this.timer ??= setInterval(() => void this.poll(), POLL_MS);
  }

  private async onEnd(tabId: string, event: CommandHookEvent): Promise<void> {
    const waiting = this.waiting.get(event.toolUseId);
    this.waiting.delete(event.toolUseId);
    const run = [...this.runs.values()].find((candidate) => candidate.toolUseId === event.toolUseId);
    if (run) {
      await run.end(event);
      return;
    }
    if (waiting && !waiting.silent) {
      // Rápido demais para o arquivo ser lido ao vivo: mostra o que o Claude recebeu.
      const started = await this.openRun(tabId, waiting.event, null);
      await started?.end(event);
      return;
    }
    if (!waiting) {
      this.earlyEnds.set(event.toolUseId, event);
      setTimeout(() => this.earlyEnds.delete(event.toolUseId), 10_000);
    }
  }

  /** Procura, para cada comando à espera, o arquivo de saída que o Claude criou para ele. */
  private async poll(): Promise<void> {
    if (this.polling) {
      return;
    }
    this.polling = true;
    try {
      this.expire();
      for (const [sessionId, group] of this.groupsBySession()) {
        await this.matchSession(sessionId, group);
      }
      if (this.waiting.size === 0 && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    } finally {
      this.polling = false;
    }
  }

  private expire(): void {
    for (const [id, waiting] of this.waiting) {
      if (this.now() - waiting.since > WAIT_LIMIT_MS) {
        this.waiting.delete(id);
      }
    }
  }

  private groupsBySession(): Map<string, Waiting[]> {
    const groups = new Map<string, Waiting[]>();
    for (const waiting of this.waiting.values()) {
      groups.set(waiting.event.sessionId, [...(groups.get(waiting.event.sessionId) ?? []), waiting]);
    }
    return groups;
  }

  private async matchSession(sessionId: string, group: ReadonlyArray<Waiting>): Promise<void> {
    const dir = await this.deps.outputs.tasksDir(sessionId);
    if (!dir) {
      return;
    }
    const since = Math.min(...group.map((waiting) => waiting.since)) - 1000;
    const remaining = [...group];
    const files = await this.deps.outputs.newOutputs(dir, since, this.taken);
    for (const [file, line] of await this.deps.outputs.writers(files)) {
      const [match, ...others] = ownersOf(line, remaining);
      if (others.length > 0) {
        continue;
      }
      this.taken.add(file);
      if (match) {
        remaining.splice(remaining.indexOf(match), 1);
        // Terminou enquanto os anteriores abriam: o fim dele já mostrou a saída.
        const stillRunning = this.waiting.delete(match.event.toolUseId);
        await (match.silent || !stillRunning ? Promise.resolve() : this.openRun(match.tabId, match.event, file));
      }
    }
  }

  private async openRun(tabId: string, event: CommandHookEvent, claudeFile: string | null): Promise<MirrorRun | null> {
    const tab = await this.deps.tabOf(tabId);
    if (!tab) {
      return null;
    }
    const sessionName = await this.numbers.nextSession(tab.tmuxSessionName);
    const entryId = this.begin(tabId, event);
    const run = await MirrorRun.open({
      tab,
      event,
      sessionName,
      claudeFile,
      file: path.join(this.deps.directory, `${sessionName}.log`),
      terminals: this.deps.terminals,
      onFinished: () => this.runs.delete(sessionName),
      record: (record, output) =>
        void entryId.then((id) => this.deps.history?.record(tabId, record, output, id)).then(() => this.deps.recorded?.(tabId))
    });
    this.runs.set(sessionName, run);
    await this.adopt(tabId, { tabSessionName: tab.tmuxSessionName, sessionName, title: commandTitle(event.command) });
    const early = this.earlyEnds.get(event.toolUseId);
    if (early) {
      this.earlyEnds.delete(event.toolUseId);
      await run.end(early);
    }
    return run;
  }

  /** Terminal novo da aba (espelho ou "Rodar de novo"): ganha título, aparece na view e respeita o limite. */
  public async adopt(tabId: string, session: { readonly tabSessionName: string; readonly sessionName: string; readonly title: string }): Promise<void> {
    this.titles.set(session.sessionName, session.title);
    this.deps.opened(tabId, { sessionName: session.sessionName, title: session.title });
    await this.trim(tabId, session.tabSessionName).catch(() => undefined);
  }

  /** O comando entra no histórico como `rodando` já no começo (sobrevive a um desligamento no meio). */
  private async begin(tabId: string, event: CommandHookEvent): Promise<string | undefined> {
    const id = await this.deps.history?.begin(tabId, { startedAt: this.now(), command: event.command, cwd: event.cwd }).catch(() => undefined);
    this.deps.recorded?.(tabId);
    return id;
  }
}
