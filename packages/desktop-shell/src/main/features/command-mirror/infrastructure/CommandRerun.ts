import fs from 'node:fs/promises';
import { canRerun, type CommandRerunner, commandTitle, type RestorableCommand, type TerminalSessionGateway } from '@bento/core-domain';
import { type CommandStart } from './CommandHistory';
import { type CommandNumbers } from './CommandNumbers';
import { type MirrorTab } from './MirrorRun';

export interface CommandRerunDeps {
  readonly tabOf: (tabId: string) => Promise<MirrorTab | null>;
  readonly terminals: Pick<TerminalSessionGateway, 'ensureSession'>;
  readonly numbers: Pick<CommandNumbers, 'nextSession'>;
  /** Terminal novo aparece na view da aba com título e conta no limite de 10 (`CommandMirror.adopt`). */
  readonly adopt: (tabId: string, session: { readonly tabSessionName: string; readonly sessionName: string; readonly title: string }) => Promise<void>;
  readonly history: {
    begin(tabId: string, start: CommandStart): Promise<string>;
    settle(tabId: string, entryIds: ReadonlyArray<string>, status: string): Promise<void>;
  };
  readonly recorded?: (tabId: string) => void;
  readonly now?: () => number;
}

/** Quem ainda aparece como pendente sai da lista de interrompidos quando roda de novo. */
const PENDING = new Set(['rodando', 'desligado']);

/**
 * "Rodar de novo" (clique no painel "Comandos" ou "Religar sozinho" depois de reiniciar): abre um
 * terminal de comando da aba na pasta original e roda o comando guardado. O registro novo entra
 * como `rodando` e herda a marca "Religar sozinho"; o antigo sai dos interrompidos.
 */
export class CommandRerun implements CommandRerunner {
  public constructor(private readonly deps: CommandRerunDeps) {}

  public async rerun(tabId: string, command: RestorableCommand): Promise<boolean> {
    const tab = await this.deps.tabOf(tabId);
    if (!tab || !canRerun(command.command)) {
      return false;
    }
    const sessionName = await this.deps.numbers.nextSession(tab.tmuxSessionName);
    const cwd = (await fs.stat(command.cwd).catch(() => null))?.isDirectory() === true ? command.cwd : tab.workspaceDirectory;
    const start = { startedAt: this.deps.now?.() ?? Date.now(), command: command.command, cwd, autoRestart: command.autoRestart === true };
    await this.deps.history.begin(tabId, start);
    if (PENDING.has(command.status)) {
      await this.deps.history.settle(tabId, [command.id], 'interrompido');
    }
    await this.deps.terminals.ensureSession({
      sessionName,
      workingDirectory: cwd,
      tabIndex: tab.index,
      portOffset: tab.portOffset,
      command: { kind: 'rerun', cwd, command: command.command, typedIn: command.origin === 'terminal' ? 'terminal' : 'claude' },
      keepOutputOnExit: true
    });
    await this.deps.adopt(tabId, { tabSessionName: tab.tmuxSessionName, sessionName, title: commandTitle(command.command) });
    this.deps.recorded?.(tabId);
    return true;
  }
}
