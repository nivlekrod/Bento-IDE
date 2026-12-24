import path from 'node:path';
import { sameDirectory, type WorktreeRemovalGateway } from '@bento/core-domain';
import { listEnvironmentCheckouts, removeEnvironmentIfEmpty } from '../../../shared/environmentDirectory';
import { type GitRunner } from '../../../shared/gitRunner';


/**
 * Apaga worktree pela tela Recursos só com `git worktree remove` (nunca `rm` na pasta): o git recusa
 * o repositório principal e, sem `--force`, worktree com alteração. A branch fica (pode ter commits).
 * Pasta de ambiente com vários repositórios: cada worktree sai e a pasta some se só sobrar a marca.
 */
export class GitWorktreeRemovalAdapter implements WorktreeRemovalGateway {
  public constructor(private readonly runGit: GitRunner) {}

  public async remove(directory: string, options: { readonly force: boolean }): Promise<void> {
    const checkouts = await listEnvironmentCheckouts(directory);
    const repos = checkouts.length > 0 ? checkouts.map((relative) => path.join(directory, relative)) : [directory];
    for (const repo of repos) {
      await this.removeCheckout(repo, options.force);
    }
    if (checkouts.length > 0) {
      await removeEnvironmentIfEmpty(directory);
    }
  }

  private async removeCheckout(repo: string, force: boolean): Promise<void> {
    const commonDir = await this.git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']).catch(() => null);
    if (commonDir === null) {
      throw new Error(`Não é uma worktree do git: ${repo}`);
    }
    const mainRepo = path.dirname(commonDir.trim());
    if (sameDirectory(path.resolve(mainRepo), path.resolve(repo))) {
      throw new Error('Esse é o repositório principal, não uma worktree.');
    }
    await this.git(mainRepo, ['worktree', 'remove', ...(force ? ['--force'] : []), path.resolve(repo)]);
  }

  private async git(cwd: string, args: ReadonlyArray<string>): Promise<string> {
    try {
      return await this.runGit(cwd, args, { timeout: 30_000 });
    } catch (error: unknown) {
      const stderr = (error as { stderr?: unknown }).stderr;
      throw new Error(typeof stderr === 'string' && stderr.trim() ? `git: ${stderr.trim().split('\n')[0] ?? ''}` : 'O git falhou.');
    }
  }
}
