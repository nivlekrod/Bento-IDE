/** Processo vivo; o que custa ler (quem abriu, executável) só é lido quando alguém pergunta. */
export interface RunningProcess {
  readonly pid: number;
  /** Programa e argumentos, como foram passados. */
  readonly args: ReadonlyArray<string>;
  parent(): Promise<RunningProcess | null>;
  /** Caminho do executável; null se o sistema não deixa ver. */
  executable(): Promise<string | null>;
}

/** Processos da máquina que mostram a linha de comando para esta pessoa. */
export interface RunningProcesses {
  list(): Promise<ReadonlyArray<RunningProcess>>;
}
