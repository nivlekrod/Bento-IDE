/** Shells em que as sessões de terminal rodam. */
export interface SessionShells {
  /** O dos terminais da pessoa. */
  readonly interactive: string;
  /** Bash do Git, o mesmo em que o Claude roda os comandos; null sem Git. */
  readonly bash: string | null;
}
