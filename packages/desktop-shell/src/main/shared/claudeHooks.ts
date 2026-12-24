/**
 * Um hook `command` do `--settings` do Claude Code. Com `args`, o Claude abre o programa direto, sem
 * shell; sem, `command` é um roteiro de `sh`. Todo hook do Bento sai com 0, sem saída (R48).
 */
export interface ClaudeHook {
  readonly type: 'command';
  readonly command: string;
  readonly args?: ReadonlyArray<string>;
  readonly timeout: number;
  /** O Claude segue sem esperar. */
  readonly async?: boolean;
}

/** Os hooks que o Bento põe no Claude de cada aba, escritos para este sistema. */
export interface ClaudeHooks {
  /** `matcher` das ferramentas do Claude que rodam comando num shell. */
  readonly shellTools: string;
  /** Manda o evento inteiro ao Bento; o token vai num arquivo 0600, fora da linha de comando. */
  notify(url: string, headerFile: string): ClaudeHook;
  /** Acrescenta "<ms>\t<caminho>" do arquivo gravado; conteúdo de arquivo e de conversa nunca entra. */
  recordTouch(logPath: string): ClaudeHook;
  /** Acrescenta a pasta atual e os caminhos citados no comando, nunca o comando. */
  recordClaims(logPath: string): Promise<ClaudeHook>;
}
