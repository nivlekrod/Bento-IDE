import { claudeSessionName, isCommandSessionOf } from '../../task-tabs';

/** Um pane do tmux só pelos metadados: nunca a tela, o comando digitado nem o ambiente. */
export interface SessionPaneState {
  readonly session: string;
  /** Processo do pane vivo (`pane_dead` = 0). */
  readonly alive: boolean;
  /** Shell interativo na frente: o comando de partida já terminou e sobrou o shell. */
  readonly shellInFront: boolean;
}

/** Estado de todas as sessões do tmux do Bento numa leitura só (R76). */
export interface TabSessionStateGateway {
  readAll(): Promise<ReadonlyArray<SessionPaneState>>;
}

export type ClaudeSessionState = 'running' | 'exited' | 'absent';

export interface TabSessionsSummary {
  readonly terminal: boolean;
  readonly claude: ClaudeSessionState;
  /** Terminais de comando (`<aba>_cmd<n>`) com o processo ainda vivo. */
  readonly commands: number;
}

/** Sessões agrupadas por nome (uma sessão pode ter mais de um pane). */
export function indexPanes(panes: ReadonlyArray<SessionPaneState>): ReadonlyMap<string, ReadonlyArray<SessionPaneState>> {
  const bySession = new Map<string, SessionPaneState[]>();
  for (const pane of panes) {
    bySession.set(pane.session, [...(bySession.get(pane.session) ?? []), pane]);
  }
  return bySession;
}

function claudeState(panes: ReadonlyArray<SessionPaneState> | undefined): ClaudeSessionState {
  if (!panes || panes.length === 0) {
    return 'absent';
  }
  // `claude; exec $SHELL -l`: com o Claude rodando, o `sh -c` fica na frente; quando ele sai, o shell assume.
  return panes.some((pane) => pane.alive && !pane.shellInFront) ? 'running' : 'exited';
}

/** Terminal comum, Claude e terminais de comando vivos de uma aba, só pelo nome tmux dela. */
export function summarizeTabSessions(tabSession: string, bySession: ReadonlyMap<string, ReadonlyArray<SessionPaneState>>): TabSessionsSummary {
  let commands = 0;
  for (const [name, panes] of bySession) {
    if (isCommandSessionOf(tabSession, name) && panes.some((pane) => pane.alive)) {
      commands += 1;
    }
  }
  return {
    terminal: (bySession.get(tabSession) ?? []).some((pane) => pane.alive),
    claude: claudeState(bySession.get(claudeSessionName(tabSession))),
    commands
  };
}
