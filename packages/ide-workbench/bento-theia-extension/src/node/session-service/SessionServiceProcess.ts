import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ShellProcess } from '@theia/terminal/lib/node/shell-process.js';
import { type SessionServiceAddress, SessionView } from './sessionView.js';

export const SESSION_TARGET = Symbol('SessionTarget');

/** Qual sessão, e onde o serviço atende. */
export interface SessionTarget {
  readonly address: SessionServiceAddress;
  readonly sessionName: string;
}

/**
 * Terminal do Theia que mostra uma sessão guardada pelo serviço do Bento (Windows): o equivalente do
 * `tmux attach`, sem abrir programa nenhum. Fechar o terminal não encerra a sessão. Criado com
 * `isPseudo`, para o Theia também não abrir um console.
 */
@injectable()
export class SessionServiceProcess extends ShellProcess {
  @inject(SESSION_TARGET)
  private readonly target: SessionTarget;

  private view: SessionView;

  @postConstruct()
  protected watch(): void {
    const { cols, rows } = this.options.options as { readonly cols: number; readonly rows: number };
    this.view = new SessionView(this.target.address, { name: this.target.sessionName, cols, rows }, {
      onData: (text) => this.ringBuffer.enq(text),
      onEnd: (problem) => this.finish(problem)
    });
  }

  public override write(data: string): void {
    this.view.write(data);
  }

  public override resize(cols: number, rows: number): void {
    if (cols >= 1 && rows >= 1) {
      this.view.resize(cols, rows);
    }
  }

  public override kill(): void {
    this.view.close();
  }

  private finish(problem: string | null): void {
    if (problem !== null) {
      this.ringBuffer.enq(`\r\n${problem}\r\n`);
    }
    const code = problem === null ? 0 : 1;
    this.onTerminalExit(code, undefined);
    process.nextTick(() => this.emitOnClose(code, undefined));
  }
}
