import path from 'node:path';
import { sameDirectory, type WorktreeRemovalGateway } from '@bento/core-domain';
import { listEnvironmentCheckouts, removeEnvironmentIfEmpty } from '../../../shared/environmentDirectory';
import { type GitRunner } from '../../../shared/gitRunner';
import { realDirectory } from '../../../shared/realDirectory';
import { type SharedFiles } from '../../../shared/sharedFiles';
import { type WorktreeRemover } from '../../../shared/worktreeRemover';

const TIMEOUT_MS = 30_000;

/**
 * Apaga worktree pela tela Recursos só com `git worktree remove` (nunca `rm` na pasta): o git recusa
 * o repositório principal e, sem `--force`, worktree com alteração. A branch fica (pode ter commits).
 * Pasta de ambiente com vários repositórios: cada worktree sai e a pasta some se só sobrar a marca.
 */
export class GitWorktreeRemovalAdapter implements WorktreeRemovalGateway {
  public constructor(
    private readonly runGit: GitRunner,
    private readonly remover: WorktreeRemover,
    private readonly files: SharedFiles
  ) {}

  public async remove(directory: string, options: { readonly force: boolean }): Promise<void> {
    const checkouts = await listEnvironmentCheckouts(directory);
    const repos = checkouts.length > 0 ? checkouts.map((relative) => path.join(directory, relative)) : [directory];
    for (const repo of repos) {
      await this.removeCheckout(repo, options.force);
    }
    if (checkouts.length > 0) {
      await removeEnvironmentIfEmpty(this.files, directory);
    }
  }

  private async removeCheckout(repo: string, force: boolean): Promise<void> {
    const commonDir = await this.runGit(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { timeout: TIMEOUT_MS }).catch(() => null);
    if (commonDir === null) {
      throw new Error(`Não é uma worktree do git: ${repo}`);
    }
    const mainRepo = path.dirname(commonDir.trim());
    if (sameDirectory(await realDirectory(mainRepo), await realDirectory(repo))) {
      throw new Error('Esse é o repositório principal, não uma worktree.');
    }
    try {
      await this.remover.removeWorktree(mainRepo, repo, { force, timeout: TIMEOUT_MS });
    } catch (error: unknown) {
      const stderr = (error as { stderr?: unknown }).stderr;
      throw new Error(typeof stderr === 'string' && stderr.trim() ? `git: ${stderr.trim().split('\n')[0] ?? ''}` : 'O git falhou.');
    }
  }
}
