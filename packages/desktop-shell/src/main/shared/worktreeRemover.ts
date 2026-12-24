export interface RemoveWorktreeOptions {
  readonly force: boolean;
  readonly timeout?: number;
}

/**
 * Único caminho que apaga worktree. O que está do outro lado de um link (pasta compartilhada da raiz,
 * `node_modules`) nunca é tocado: cada sistema garante isso do seu jeito em `main/platform`.
 */
export interface WorktreeRemover {
  /** `git worktree remove`: recusa o repositório principal e, sem `force`, worktree com alteração. */
  readonly removeWorktree: (mainRepository: string, directory: string, options: RemoveWorktreeOptions) => Promise<void>;
  /** Pasta que não é (mais) worktree do git. */
  readonly removeFolder: (directory: string) => Promise<void>;
}
