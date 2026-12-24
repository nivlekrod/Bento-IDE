export interface ProcessRow {
  readonly pid: number;
  /** Quem abriu; 0 quando já saiu. */
  readonly ppid: number;
  readonly rssBytes: number;
  /** Nome do programa. */
  readonly comm: string;
}

/** RAM dos processos da máquina, numa leitura só. */
export interface ProcessMemory {
  list(): Promise<ReadonlyArray<ProcessRow>>;
  /** Argumentos de um processo da última leitura; vazio se não dá para ver. */
  argsOf(pid: number): Promise<ReadonlyArray<string>>;
}
