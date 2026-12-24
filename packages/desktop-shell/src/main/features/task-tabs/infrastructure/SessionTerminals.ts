import { type EnsureTerminalSessionRequest, type TerminalSessionGateway } from '@bento/core-domain';

/** Sessões de terminal como o resto do main usa: tmux no Linux, serviço de sessões no Windows. */
export interface SessionTerminals extends TerminalSessionGateway {
  hasSession(sessionName: string): Promise<boolean>;
  killSessions(sessionNames: ReadonlyArray<string>): Promise<void>;
  /** Ambiente extra da aba, só ao criar a sessão (compose compartilhado da worktree, R69); o da chamada vence. */
  setSessionEnvironment(resolve: (request: Omit<EnsureTerminalSessionRequest, 'command'>) => Promise<Record<string, string>>): void;
}

/** Telas dos terminais, para a foto que volta depois de reiniciar (R65). */
export interface SessionScreens {
  /** Texto com cores da tela inteira de cada sessão que `choose` pedir, entre as que existem. */
  read(choose: (names: ReadonlyArray<string>) => ReadonlyArray<string>): Promise<ReadonlyMap<string, string>>;
  /** Igual, sem voltar para o laço de eventos: ao fechar o app não há depois. */
  readSync(choose: (names: ReadonlyArray<string>) => ReadonlyArray<string>): ReadonlyMap<string, string>;
}
