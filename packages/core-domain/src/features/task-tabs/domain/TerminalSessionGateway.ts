/** Programa e argumentos, sem shell no meio: quem abre é que sabe citar no sistema dele. */
export interface ProgramCall {
  readonly program: string;
  readonly args: ReadonlyArray<string>;
}

/** O que a sessão roda ao nascer; cada adaptador traduz para o sistema dele. */
export type SessionCommand =
  /** Roda o programa; se ele sair com erro, avisa e roda o `fallback`. No fim a sessão continua num shell. */
  | {
      readonly kind: 'program';
      readonly run: ProgramCall;
      readonly fallback?: { readonly run: ProgramCall; readonly notice: string | null };
    }
  /** Mostra o arquivo enquanto ele cresce; quando `<arquivo>.done` aparece, mostra o fim, apaga os dois e termina. */
  | { readonly kind: 'follow'; readonly file: string }
  /** Comando de texto rodado de novo: pasta e comando no topo, código de saída no fim. */
  | { readonly kind: 'rerun'; readonly cwd: string; readonly command: string; readonly typedIn: 'claude' | 'terminal' };

export interface EnsureTerminalSessionRequest {
  readonly sessionName: string;
  readonly workingDirectory: string;
  readonly tabIndex: number;
  readonly portOffset: number;
  /** Variáveis definidas só nesta sessão (ex.: CLAUDE_CONFIG_DIR). */
  readonly environment?: Readonly<Record<string, string>>;
  /** Variáveis removidas do ambiente do comando inicial. */
  readonly unsetEnvironment?: ReadonlyArray<string>;
  /** Comando inicial da sessão; ausente = shell padrão do tmux. */
  readonly command?: SessionCommand;
  /** Ao sair o comando, a tela fica com a saída e sem processo nenhum (`remain-on-exit` do tmux). */
  readonly keepOutputOnExit?: boolean;
  /**
   * Foto da tela guardada antes de o computador desligar: a sessão nova mostra o arquivo e só então
   * abre o shell (ou, com `keepOutputOnExit` e sem comando, fica só com a tela). Só vale ao criar.
   */
  readonly replayFile?: string;
}

export interface TerminalSessionGateway {
  ensureSession(request: EnsureTerminalSessionRequest): Promise<void>;
  /** Encerra a sessão e todos os processos dela (MCPs inclusos). */
  killSession(sessionName: string): Promise<void>;
  /** Várias de uma vez (1 leitura de processos, comandos do tmux em blocos); sem ela, uma a uma. */
  killSessions?(sessionNames: ReadonlyArray<string>): Promise<void>;
  /** Nomes de todas as sessões existentes. */
  listSessions(): Promise<ReadonlyArray<string>>;
}
