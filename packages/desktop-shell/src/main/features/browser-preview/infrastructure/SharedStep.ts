/** Etapa que nunca roda duas vezes ao mesmo tempo: quem chega no meio espera a mesma. */
export class SharedStep<T> {
  /** A que está em andamento; null = nenhuma. */
  public running: Promise<T> | null = null;

  public run(action: () => Promise<T>): Promise<T> {
    this.running ??= action().finally(() => {
      this.running = null;
    });
    return this.running;
  }
}
