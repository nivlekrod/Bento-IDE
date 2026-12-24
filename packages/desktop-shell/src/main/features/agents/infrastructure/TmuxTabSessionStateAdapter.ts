import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { type SessionPaneState, type TabSessionStateGateway } from '@bento/core-domain';

const execFileAsync = promisify(execFile);

/** Só metadados: nome da sessão, pane morto e o nome do processo da frente (que nunca sai daqui). */
const PANE_FORMAT = '#{session_name}\t#{pane_dead}\t#{pane_current_command}';

/**
 * Shells interativos. O `sh` fica de fora de propósito: é ele que sobe o Claude (`sh -c 'claude; exec
 * $SHELL -l'`) e fica na frente enquanto o Claude roda; quando o Claude sai, o `exec` põe o shell.
 */
const INTERACTIVE_SHELLS = new Set(['bash', 'zsh', 'fish', 'ksh', 'mksh', 'tcsh', 'csh', 'nu', 'xonsh', 'elvish', 'pwsh']);

const NO_SERVER = /no server running|error connecting to|No such file or directory/;

export function parseSessionPanes(output: string): SessionPaneState[] {
  return output.split('\n').flatMap((line) => {
    const [session, dead, command] = line.split('\t');
    if (!session || (dead !== '0' && dead !== '1')) {
      return [];
    }
    return [{ session, alive: dead === '0', shellInFront: INTERACTIVE_SHELLS.has((command ?? '').replace(/^-/, '')) }];
  });
}

/**
 * Estado das sessões do Bento num `tmux list-panes -a` só (R76): nunca lê a tela, o ambiente nem o
 * comando digitado. Sem servidor do tmux (nenhuma sessão ainda) a lista vem vazia; outra falha sobe,
 * para a resposta não dizer "sem Claude" quando o tmux só não respondeu (R55).
 */
export class TmuxTabSessionStateAdapter implements TabSessionStateGateway {
  public constructor(
    private readonly socketPath: string,
    private readonly tmuxBinary: string = '/usr/bin/tmux'
  ) {}

  public async readAll(): Promise<ReadonlyArray<SessionPaneState>> {
    try {
      const { stdout } = await execFileAsync(this.tmuxBinary, ['-S', this.socketPath, 'list-panes', '-a', '-F', PANE_FORMAT]);
      return parseSessionPanes(stdout);
    } catch (error: unknown) {
      if (NO_SERVER.test(String((error as { stderr?: unknown }).stderr ?? ''))) {
        return [];
      }
      throw new Error('Não deu para ler as sessões do tmux agora; tente de novo.', { cause: error });
    }
  }
}
