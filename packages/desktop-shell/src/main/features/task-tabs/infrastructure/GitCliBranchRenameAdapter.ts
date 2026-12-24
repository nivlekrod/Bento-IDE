import { type BranchRenameGateway } from '@bento/core-domain';
import { type GitRunner } from '../../../shared/gitRunner';
import { refExists } from './gitRepoQueries';

/** Última linha útil do erro do git (`fatal: ...`), sem o comando inteiro. */
function gitReason(error: unknown): string {
  const stderr = (error as { stderr?: unknown }).stderr;
  const text = typeof stderr === 'string' && stderr.trim().length > 0 ? stderr : error instanceof Error ? error.message : String(error);
  return text.trim().split('\n').pop()?.replace(/^(fatal|error): /, '') ?? 'falha no git';
}

/**
 * `git branch -m` na worktree da aba. Vale com a branch em uso nessa worktree (o HEAD dela acompanha)
 * e leva junto a configuração da branch (upstream). A branch no remoto não muda.
 */
export class GitCliBranchRenameAdapter implements BranchRenameGateway {
  public constructor(private readonly git: GitRunner) {}

  public async rename(directory: string, from: string, to: string): Promise<void> {
    await this.git(directory, ['check-ref-format', '--branch', to]).catch(() => {
      throw new Error(`Nome de branch inválido: "${to}".`);
    });
    if (!(await refExists(this.git, directory, `refs/heads/${from}`))) {
      throw new Error(`A branch "${from}" não existe mais.`);
    }
    if (await refExists(this.git, directory, `refs/heads/${to}`)) {
      throw new Error(`Já existe a branch "${to}".`);
    }
    await this.git(directory, ['branch', '-m', from, to]).catch((error: unknown) => {
      throw new Error(`git branch -m falhou: ${gitReason(error)}.`);
    });
  }
}
