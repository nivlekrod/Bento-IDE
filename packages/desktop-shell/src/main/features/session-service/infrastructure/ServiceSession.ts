import fs from 'node:fs/promises';
import os from 'node:os';
import { type ConsoleOpener, type OpenConsole } from './ConsoleOpener';
import { followFile } from './followFile';
import { SessionScreen } from './SessionScreen';
import { type ServiceMessage, type SessionInfo, type SessionLaunch, type TerminalSize } from './sessionProtocol';

/** O mesmo tamanho em que o tmux abre uma sessão sem ninguém ligado. */
const FIRST_SIZE: TerminalSize = { cols: 80, rows: 24 };
/** Com caminho maior, o Windows não abre programa nenhum na pasta. */
const MAX_FOLDER_LENGTH = 258;
/** Texto ainda não mostrado a partir do qual o programa espera, e o que basta para ele seguir. */
const PAUSE_AT = 100_000;
const RESUME_AT = 10_000;

/** Quem está vendo a sessão. */
export interface SessionViewer {
  send(message: ServiceMessage): void;
  /** Quanto ainda falta sair para ele. */
  backlog(): number;
  isOpen(): boolean;
}

export interface ServiceSessionDeps {
  readonly openConsole: ConsoleOpener;
  readonly windowsBuild: number;
  /** A sessão acabou e não fica na lista. */
  readonly gone: () => void;
}

/** Por que nenhum programa abre nesta pasta; null = abre. */
async function folderProblem(folder: string): Promise<string | null> {
  if (folder.length > MAX_FOLDER_LENGTH) {
    return 'tem um caminho comprido demais para o Windows';
  }
  return (await fs.stat(folder).then((stat) => stat.isDirectory(), () => false)) ? null : 'não existe mais';
}

/** Uma sessão viva: os programas dela, a tela guardada e quem está vendo. */
export class ServiceSession {
  private readonly screen: SessionScreen;
  private readonly viewers = new Set<SessionViewer>();
  private console: OpenConsole | null = null;
  private stopFollowing: (() => void) | null = null;
  private folder: string;
  private size = FIRST_SIZE;
  private resized: Promise<void> = Promise.resolve();
  private step = -1;
  private alive = true;
  private closed = false;
  private unshown = 0;
  private paused = false;
  private lastActivity = Date.now();

  public constructor(
    private readonly launch: SessionLaunch,
    private readonly deps: ServiceSessionDeps
  ) {
    this.screen = new SessionScreen(FIRST_SIZE, deps.windowsBuild);
    this.folder = launch.cwd;
  }

  public async start(): Promise<void> {
    const { replayFile, intro = '', follow } = this.launch;
    const replay = replayFile ? await fs.readFile(replayFile, 'utf8').catch(() => '') : '';
    this.print(`${replay}${intro}`);
    if (follow) {
      this.stopFollowing = followFile(follow, (text) => this.print(text), () => this.finish(0));
      return;
    }
    const problem = this.launch.steps.length > 0 ? await folderProblem(this.folder) : null;
    if (problem) {
      // Como o tmux: melhor um terminal na pasta da pessoa do que nenhum.
      this.folder = os.homedir();
      this.print(`A pasta ${this.launch.cwd} ${problem}. O terminal abriu em ${this.folder}.\n\n`);
    }
    await this.openNext(0);
  }

  public info(): SessionInfo {
    return {
      name: this.launch.name,
      alive: this.alive,
      pid: this.console?.pid ?? null,
      atShell: this.alive && this.launch.steps.length > 0 && this.step === this.launch.steps.length - 1,
      title: this.screen.title,
      lastActivityEpochSec: Math.floor(this.lastActivity / 1000)
    };
  }

  public text(): Promise<string> {
    return new Promise((resolve) => this.screen.write('', () => resolve(this.screen.text())));
  }

  /** Manda a tela e, dali em diante, tudo o que chegar, sem perder nem repetir nada no meio. */
  public async attach(viewer: SessionViewer, size: TerminalSize): Promise<void> {
    await this.resize(size);
    this.screen.write('', () => {
      if (this.closed) {
        viewer.send({ exit: 0 });
        return;
      }
      viewer.send({ result: this.screen.restoreText() });
      if (viewer.isOpen()) {
        this.viewers.add(viewer);
      }
    });
  }

  public detach(viewer: SessionViewer): void {
    this.viewers.delete(viewer);
    this.balance();
  }

  public write(data: string): void {
    this.lastActivity = Date.now();
    this.console?.write(data);
  }

  /** Termina quando a tela guardada já está no tamanho novo. */
  public resize(size: TerminalSize): Promise<void> {
    if (size.cols !== this.size.cols || size.rows !== this.size.rows) {
      this.size = size;
      if (this.console) {
        this.console.resize(size);
        this.resized = this.screen.resizeWithConsole(size);
      } else {
        this.screen.resize(size);
      }
    }
    return this.resized;
  }

  /** Fecha o console; os processos soltos dele são de quem chamou. */
  public close(): void {
    this.closed = true;
    this.alive = false;
    this.stopFollowing?.();
    this.console?.close();
    this.console = null;
    this.farewell(0);
    // Depois de quem ainda esperava a vez na tela.
    this.screen.write('', () => this.screen.dispose());
  }

  /** O programa está esperando quem vê (ou a tela) alcançar? */
  public balance(): void {
    const load = Math.max(this.unshown, ...[...this.viewers].map((viewer) => viewer.backlog()));
    if (!this.paused && load > PAUSE_AT) {
      this.paused = true;
      this.console?.pause();
    } else if (this.paused && load < RESUME_AT) {
      this.paused = false;
      this.console?.resume();
    }
  }

  private print(text: string): void {
    if (text !== '') {
      this.output(text.replace(/\r?\n/g, '\r\n'));
    }
  }

  private output(data: string): void {
    if (this.closed) {
      return;
    }
    this.lastActivity = Date.now();
    this.unshown += data.length;
    this.screen.write(data, () => {
      this.unshown -= data.length;
      this.viewers.forEach((viewer) => viewer.send({ data }));
      this.balance();
    });
    this.balance();
  }

  private async openNext(lastCode: number): Promise<void> {
    const { steps, env } = this.launch;
    const next = steps.findIndex((step, index) => index > this.step && !(step.afterFailure === true && lastCode === 0));
    const step = steps[next];
    if (!step) {
      this.finish(lastCode);
      return;
    }
    this.step = next;
    this.print(step.notice === undefined ? '' : `\n${step.notice}\n\n`);
    try {
      const opened = await this.deps.openConsole({ ...step, cwd: this.folder, env, size: this.size, cursor: await this.cursor() });
      this.use(opened);
    } catch (error: unknown) {
      this.print(`\nNão deu para abrir ${step.program}: ${error instanceof Error ? error.message : 'erro desconhecido'}\n`);
      await this.openNext(1);
    }
  }

  private use(opened: OpenConsole): void {
    if (this.closed) {
      opened.close();
      return;
    }
    this.console = opened;
    this.paused = false;
    // O tamanho pode ter mudado enquanto o console abria.
    opened.resize(this.size);
    opened.onData((data) => this.output(data));
    opened.onExit((code) => {
      this.console = null;
      void this.openNext(code);
    });
  }

  private cursor(): Promise<{ row: number; column: number } | null> {
    return new Promise((resolve) => this.screen.write('', () => resolve(this.screen.cursor())));
  }

  private finish(code: number): void {
    if (this.closed) {
      return;
    }
    this.print((this.launch.outro ?? '').replace('{code}', String(code)));
    this.alive = false;
    this.console = null;
    if (!this.launch.keepOutputOnExit) {
      this.farewell(code);
      this.deps.gone();
    }
  }

  private farewell(code: number): void {
    this.viewers.forEach((viewer) => viewer.send({ exit: code }));
    this.viewers.clear();
  }
}
