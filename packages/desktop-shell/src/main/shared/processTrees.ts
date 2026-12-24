import { type SpawnOptions } from 'node:child_process';

/** Processo que o Bento abre e precisa encerrar com tudo o que ele abrir (navegador, servidor). */
export interface ProcessTrees {
  /** Como abrir o processo para que `terminate` e `kill` alcancem os filhos dele. */
  readonly spawnOptions: Pick<SpawnOptions, 'detached' | 'windowsHide'>;
  /** O primeiro processo de cada árvore em que algum comando serve. */
  find(matches: (command: string) => boolean): Promise<number[]>;
  /** Pede para sair, sem esperar. No Windows não há pedido para processo sem janela: já encerra. */
  terminate(pid: number): void;
  /** Encerra na hora; serve no fechamento do app, que não espera promessa. */
  kill(pid: number): void;
}
