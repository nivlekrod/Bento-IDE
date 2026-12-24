/** Processos das sessões de terminal, contando os que se soltaram do console. */
export interface SessionProcesses {
  /** Os pedidos e tudo o que eles abriram. */
  familyOf(pids: ReadonlyArray<number>): Promise<ReadonlyArray<number>>;
  /** Encerra e espera sumirem. */
  end(pids: ReadonlyArray<number>): Promise<void>;
  /**
   * O Windows deixa um `conhost.exe` para trás quando o programa sai sozinho (microsoft/node-pty#965).
   * Os consoles abrem um de cada vez, então o intervalo da abertura diz qual é.
   */
  endConsoleHost(openedFrom: number, openedTo: number): Promise<void>;
}
