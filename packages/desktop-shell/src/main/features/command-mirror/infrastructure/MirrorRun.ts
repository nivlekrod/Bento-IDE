import fs from 'node:fs/promises';
import path from 'node:path';
import { type TerminalSessionGateway } from '@bento/core-domain';
import { singleQuote } from '../../../shared/posixShell';
import { type CommandHookEvent } from './CommandHookEvent';
import { type CommandRecord } from './CommandHistory';
import { OutputPump } from './OutputPump';

export interface MirrorTab {
  readonly tmuxSessionName: string;
  readonly workspaceDirectory: string;
  readonly index: number;
  readonly portOffset: number;
}

export interface MirrorRunOptions {
  readonly tab: MirrorTab;
  readonly event: CommandHookEvent;
  readonly sessionName: string;
  /** Arquivo de saída do Claude; null quando ele já sumiu (o fim usa o que o Claude recebeu). */
  readonly claudeFile: string | null;
  readonly file: string;
  readonly scriptPath: string;
  readonly terminals: Pick<TerminalSessionGateway, 'ensureSession'>;
  readonly onFinished: () => void;
  /** Comando terminado vai para o histórico da aba (saída sem o cabeçalho). */
  readonly record?: (record: CommandRecord, output: string) => void;
  readonly now?: () => number;
  readonly graceMs?: number;
}

const DIM = '\x1b[2m';
/** O Claude apaga a saída um pouco antes de o hook de fim chegar: espera por ele antes de fechar sem status. */
const HOOK_GRACE_MS = 1500;
const RESET = '\x1b[0m';

/** Cabeçalho do terminal: pasta onde o comando roda e o comando. */
export function mirrorHeader(cwd: string, command: string): string {
  return `${DIM}${cwd}${RESET}\n\x1b[1;35m❯${RESET} ${command}\n\n`;
}

/** Rodapé: como o comando terminou e quanto levou. */
export function mirrorFooter(event: CommandHookEvent | null, elapsedMs: number): string {
  const seconds = `${DIM}(${(elapsedMs / 1000).toFixed(1).replace('.', ',')} s)${RESET}`;
  if (event?.interrupted) {
    return `\n\x1b[33m■ interrompido${RESET} ${seconds}\n`;
  }
  if (event?.phase === 'failed') {
    return `\n\x1b[31m✗ terminou com erro${RESET} ${seconds}\n`;
  }
  if (event === null) {
    return `\n${DIM}● fim${RESET} ${seconds}\n`;
  }
  return `\n\x1b[32m✓ terminou${RESET} ${seconds}\n`;
}

/** Como o comando terminou, para o histórico (o código vem do `Exit code N` do Claude). */
export function recordOf(started: CommandHookEvent, event: CommandHookEvent | null, at: { readonly start: number; readonly end: number }): CommandRecord {
  const base = { startedAt: at.start, command: started.command, cwd: started.cwd, durationMs: Math.max(0, at.end - at.start) };
  if (event?.interrupted) {
    return { ...base, status: 'interrompido', exitCode: null };
  }
  if (event?.phase === 'failed') {
    const code = /^Exit code (\d+)/.exec(event.output ?? '')?.[1];
    return { ...base, status: 'erro', exitCode: code === undefined ? null : Number(code) };
  }
  return event === null ? { ...base, status: 'fim', exitCode: null } : { ...base, status: 'ok', exitCode: 0 };
}

/** Um comando espelhado: arquivo do terminal, sessão tmux e a cópia ao vivo da saída. */
export class MirrorRun {
  private pump: OutputPump | null = null;
  private finished = false;
  private graceTimer: ReturnType<typeof setTimeout> | null = null;
  /** Fim que chegou vazio com o comando ainda rodando: vale quando a saída acabar de verdade. */
  private deferred: CommandHookEvent | null = null;
  private readonly startedAt: number;

  private constructor(private readonly options: MirrorRunOptions) {
    this.startedAt = this.now();
  }

  public static async open(options: MirrorRunOptions): Promise<MirrorRun> {
    const run = new MirrorRun(options);
    const { tab, event, file } = options;
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await fs.writeFile(file, mirrorHeader(event.cwd, event.command), { mode: 0o600 });
    if (options.claudeFile) {
      run.pump = await OutputPump.start(options.claudeFile, file, { onSourceEnded: () => run.endSoon() });
    }
    const cwdExists = (await fs.stat(event.cwd).catch(() => null))?.isDirectory() === true;
    await options.terminals.ensureSession({
      sessionName: options.sessionName,
      workingDirectory: cwdExists ? event.cwd : tab.workspaceDirectory,
      tabIndex: tab.index,
      portOffset: tab.portOffset,
      command: { kind: 'posix', script: `sh ${singleQuote(options.scriptPath)} ${singleQuote(file)}` },
      keepOutputOnExit: true
    });
    return run;
  }

  public get toolUseId(): string {
    return this.options.event.toolUseId;
  }

  /** Fim do comando (null: o Claude apagou a saída sem o hook avisar). Em segundo plano, segue lendo. */
  public async end(event: CommandHookEvent | null): Promise<void> {
    if (this.finished) {
      return;
    }
    if (event?.background && this.pump) {
      await fs.appendFile(this.options.file, `\n${DIM}↻ segue em segundo plano; feche este terminal para parar de acompanhar${RESET}\n`);
      return;
    }
    if (await this.endedTooSoon(event)) {
      this.deferred = event;
      return;
    }
    this.finished = true;
    if (this.graceTimer) {
      clearTimeout(this.graceTimer);
    }
    await this.pump?.stop();
    await this.finish(event ?? this.deferred);
  }

  /**
   * O Claude Code às vezes manda o PostToolUse sem saída quando o comando passa para segundo plano
   * (sem `backgroundTaskId`). Se o arquivo de saída ainda existe, o comando não acabou: segue lendo.
   */
  private async endedTooSoon(event: CommandHookEvent | null): Promise<boolean> {
    const empty = event?.phase === 'done' && !event.interrupted && (event.output ?? '') === '';
    return empty && this.pump !== null && (await this.pump.sourceAlive());
  }

  /** Sem nada lido ao vivo, mostra o que o Claude recebeu; depois o rodapé, que fecha o terminal. */
  private async finish(event: CommandHookEvent | null): Promise<void> {
    const output = event?.output ?? '';
    if ((this.pump?.bytes ?? 0) === 0 && output.length > 0) {
      await fs.appendFile(this.options.file, output.endsWith('\n') ? output : `${output}\n`);
    }
    await this.saveToHistory(event);
    await fs.writeFile(`${this.options.file}.done`, mirrorFooter(event, this.now() - this.startedAt), { mode: 0o600 });
    this.options.onFinished();
  }

  /** Antes do `.done`: o terminal apaga o arquivo logo depois de mostrar o fim. */
  private async saveToHistory(event: CommandHookEvent | null): Promise<void> {
    if (!this.options.record) {
      return;
    }
    const { event: started } = this.options;
    const text = await fs.readFile(this.options.file, 'utf8').catch(() => '');
    const header = mirrorHeader(started.cwd, started.command);
    const output = text.startsWith(header) ? text.slice(header.length) : text;
    this.options.record(recordOf(started, event, { start: this.startedAt, end: this.now() }), output);
  }

  /** A saída sumiu: fecha sem status se o hook de fim não chegar logo. */
  public endSoon(): void {
    // O terminal pode ter sido fechado nesse meio tempo (arquivos apagados): nada a fazer.
    this.graceTimer ??= setTimeout(() => void this.end(null).catch(() => undefined), this.options.graceMs ?? HOOK_GRACE_MS);
  }

  /** Terminal fechado pela pessoa: para de ler e apaga os arquivos. */
  public async discard(): Promise<void> {
    this.finished = true;
    await this.pump?.stop();
    await fs.rm(this.options.file, { force: true });
    await fs.rm(`${this.options.file}.done`, { force: true });
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }
}
