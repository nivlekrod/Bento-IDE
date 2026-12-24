/** Arquivo da raiz do projeto usado também dentro de uma worktree. */
export interface SharedFiles {
  /** `dest` passa a ser o mesmo arquivo; `copied` = não deu para ligar e ficou uma cópia independente. Nunca sobrescreve. */
  share(source: string, dest: string): Promise<'linked' | 'copied'>;
  /** `dest` é só outro nome de `source`, criado por `share`? Então pode sair sem perder nada. */
  isShared(dest: string, source: string): Promise<boolean>;
}
