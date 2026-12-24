import { ApplicationShell } from '@theia/core/lib/browser';
import { CommandRegistry } from '@theia/core/lib/common/command';
import { OS } from '@theia/core/lib/common/os';
import { inject, injectable } from '@theia/core/shared/inversify';
import { type TerminalWidget } from '@theia/terminal/lib/browser/base/terminal-widget';
import { TerminalService } from '@theia/terminal/lib/browser/base/terminal-service';
import { CLAUDE_TERMINAL_ID } from './BentoClaudeTerminalState.js';
import { CLEAR_LINE } from './clearLine.js';

const TERMINAL_READY_DELAY_MS = 500;

/**
 * Recebe comandos clicados no chat e os digita no terminal integrado da aba (que já abre na
 * worktree). Não aperta Enter: o usuário confere o comando e confirma.
 */
@injectable()
export class BentoTerminalCommandRunner {
  @inject(ApplicationShell)
  private readonly shell: ApplicationShell;

  @inject(CommandRegistry)
  private readonly commands: CommandRegistry;

  @inject(TerminalService)
  private readonly terminals: TerminalService;

  public bind(): void {
    window.addEventListener('bento:run-command', (rawEvent) => {
      const detail = (rawEvent as CustomEvent<{ command?: string; execute?: boolean }>).detail;
      if (detail?.command) {
        void this.type(detail.command, detail.execute === true).catch((error: unknown) => console.warn('[bento] falha ao digitar no terminal', error));
      }
    });
  }

  /** Terminal de shell comum: o do Claude Code recebe só o que o usuário digita nele. */
  private pickShellTerminal(): TerminalWidget | undefined {
    const isShell = (candidate: TerminalWidget | undefined): candidate is TerminalWidget =>
      candidate !== undefined && candidate.id !== CLAUDE_TERMINAL_ID;
    const preferred = [this.terminals.currentTerminal, this.terminals.lastUsedTerminal].find(isShell);
    return preferred ?? this.terminals.all.find(isShell);
  }

  private async type(command: string, execute: boolean): Promise<void> {
    let terminal = this.pickShellTerminal();
    if (!terminal) {
      await this.commands.executeCommand('terminal:new:active:workspace');
      terminal = this.pickShellTerminal();
      await new Promise((resolve) => setTimeout(resolve, TERMINAL_READY_DELAY_MS));
    }
    if (!terminal) {
      return;
    }
    await this.shell.revealWidget(terminal.id);
    this.shell.expandPanel('bottom');
    this.shell.activateWidget(terminal.id);
    // Limpa o que já estava digitado: clicar em outro comando substitui o anterior, não concatena.
    // Linhas múltiplas viram Enter entre elas; no fim, Enter só quando o usuário pediu para executar.
    const text = command.replace(/\n/g, '\r');
    terminal.sendText(`${OS.backend.isWindows ? CLEAR_LINE.windows : CLEAR_LINE.posix}${text}${execute ? '\r' : ''}`);
  }
}
