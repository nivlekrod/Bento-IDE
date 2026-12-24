export interface LoginTerminalRequest {
  readonly configDir: string;
  readonly claudeBin: string;
  /** Ambiente já isolado: pasta da conta e nenhuma chave de API. */
  readonly env: Readonly<Record<string, string>>;
}

/** Janela em que a pessoa faz o login do Claude Code; o Bento só abre, nunca lê a credencial. */
export interface LoginTerminal {
  /** Nome do terminal aberto; null se a máquina não tem nenhum. */
  open(request: LoginTerminalRequest): Promise<string | null>;
  /** O mesmo login feito à mão, no shell deste sistema. */
  manualCommand(configDir: string, claude: string): string;
}
