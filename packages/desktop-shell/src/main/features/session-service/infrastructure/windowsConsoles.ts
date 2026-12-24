import fs from 'node:fs';
import path from 'node:path';
import { type IPty, spawn as spawnInConsole } from 'node-pty';
import { type SessionProcesses } from '../../../shared/sessionProcesses';
import { windowsCommandLine } from '../../../shared/windowsCommandLine';
import { type ConsoleOpener, type ConsoleRequest, type OpenConsole } from './ConsoleOpener';

const START_LIMIT_MS = 8000;
const CURSOR_QUESTION = '\x1b[6n';

export interface WindowsConsoles {
  readonly open: ConsoleOpener;
  /** O `node-pty` lança fora da chamada quando o Windows recusa o programa: o erro é da abertura em curso. */
  readonly fail: (error: Error) => void;
}

/** Com o console esperando a posição do cursor, a pergunta dele não segue para a tela. */
function answerCursor(pty: IPty, cursor: ConsoleRequest['cursor'], data: string): string {
  if (!cursor || !data.includes(CURSOR_QUESTION)) {
    return data;
  }
  pty.write(`\x1b[${cursor.row + 1};${cursor.column + 1}R`);
  return data.replace(CURSOR_QUESTION, '');
}

async function untilStarted(pty: IPty, failed: Promise<never>): Promise<void> {
  const deadline = Date.now() + START_LIMIT_MS;
  while (!(pty.pid > 0)) {
    if (Date.now() > deadline) {
      throw new Error('o Windows não respondeu');
    }
    await Promise.race([failed, new Promise((resolve) => setTimeout(resolve, 5))]);
  }
}

function openPty({ program, args, cwd, env, size, cursor }: ConsoleRequest): IPty {
  // `lstat`: o programa instalado pela loja é um atalho que nem deixa ler o alvo.
  if (!path.win32.isAbsolute(program) || !fs.lstatSync(program, { throwIfNoEntry: false })) {
    throw new Error('o programa não existe');
  }
  return spawnInConsole(program, windowsCommandLine(args), { ...size, cwd, env: { ...env }, conptyInheritCursor: cursor !== null });
}

class WindowsConsole implements OpenConsole {
  /** O que o programa disse antes de haver quem escute. */
  private readonly early: string[] = [];
  private toViewer = (data: string): void => void this.early.push(data);
  private toOwner = (_code: number): void => undefined;
  private closed = false;

  public constructor(
    private readonly pty: IPty,
    private cursor: ConsoleRequest['cursor']
  ) {
    pty.onData((data) => {
      const rest = answerCursor(pty, this.cursor, data);
      this.cursor = rest === data ? this.cursor : null;
      this.toViewer(rest);
    });
  }

  public get pid(): number {
    return this.pty.pid;
  }

  /** `cleanUp`: o programa saiu sozinho, e nesse caso o Windows deixa o hospedeiro do console para trás. */
  public watchExit(cleanUp: () => void): void {
    this.pty.onExit(({ exitCode }) => {
      if (!this.closed) {
        this.close();
        cleanUp();
        this.toOwner(exitCode);
      }
    });
  }

  public onData(listener: (data: string) => void): void {
    this.toViewer = listener;
    this.early.splice(0).forEach(listener);
  }

  public onExit(listener: (code: number) => void): void {
    this.toOwner = listener;
  }

  public write(data: string): void {
    this.pty.write(data);
  }

  public resize({ cols, rows }: ConsoleRequest['size']): void {
    this.pty.resize(cols, rows);
  }

  public pause(): void {
    this.pty.pause();
  }

  public resume(): void {
    this.pty.resume();
  }

  /** Uma vez só: a segunda derrubaria o serviço inteiro. */
  public close(): void {
    if (!this.closed) {
      this.closed = true;
      this.pty.kill();
    }
  }
}

/** Consoles do próprio Windows (ConPTY), abertos um por vez. */
export function createWindowsConsoles(system: Pick<SessionProcesses, 'endConsoleHost'>): WindowsConsoles {
  let turn: Promise<unknown> = Promise.resolve();
  let fail: (error: Error) => void = () => undefined;

  const openNow = async (request: ConsoleRequest): Promise<OpenConsole> => {
    const failed = new Promise<never>((_, reject) => {
      fail = reject;
    });
    failed.catch(() => undefined);
    const openedFrom = Date.now();
    const pty = openPty(request);
    const opened = new WindowsConsole(pty, request.cursor);
    await untilStarted(pty, failed);
    const openedTo = Date.now();
    opened.watchExit(() => void system.endConsoleHost(openedFrom, openedTo).catch(() => undefined));
    return opened;
  };

  return {
    open: (request) => {
      const opened = turn.then(() => openNow(request));
      turn = opened.catch(() => undefined);
      return opened;
    },
    fail: (error) => fail(error)
  };
}
