import fs from 'node:fs/promises';
import path from 'node:path';
import { type GitRunner } from '../../../shared/gitRunner';

/** Consultas ao Git usadas pelos adaptadores de worktree (sem efeito no repositório). */
export async function refExists(git: GitRunner, repoDir: string, ref: string): Promise<boolean> {
  try {
    await git(repoDir, ['show-ref', '--verify', '--quiet', ref]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Local primeiro, depois remota (`origin/<branch>`). Nunca cai silenciosamente em outra branch:
 * se a base foi removida, o usuário precisa saber.
 */
export async function resolveStartPoint(git: GitRunner, repoDir: string, branch: string): Promise<string> {
  if (await refExists(git, repoDir, `refs/heads/${branch}`)) {
    return branch;
  }
  const remotes = (await git(repoDir, ['remote'])).split('\n').map((r) => r.trim());
  for (const remote of remotes.filter((name) => name.length > 0)) {
    if (await refExists(git, repoDir, `refs/remotes/${remote}/${branch}`)) {
      return `${remote}/${branch}`;
    }
  }
  throw new Error(
    `A branch base "${branch}" não existe mais. Reconfigure as branches principais do projeto.`
  );
}

/** Branch atual do projeto (origem quando nenhuma base foi escolhida); null em HEAD destacado. */
export async function currentBranchName(git: GitRunner, repoDir: string): Promise<string | null> {
  try {
    const name = (await git(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    return name.length > 0 && name !== 'HEAD' ? name : null;
  } catch {
    return null;
  }
}

/** Prefere o checkout que está na branch base (suas dependências batem com ela); senão a raiz. */
export async function resolveDependencySource(
  git: GitRunner,
  repoDir: string,
  baseBranch: string | undefined
): Promise<string> {
  if (!baseBranch) {
    return repoDir;
  }
  try {
    const listing = await git(repoDir, ['worktree', 'list', '--porcelain']);
    for (const block of listing.split('\n\n')) {
      const lines = block.split('\n');
      const worktreeLine = lines.find((line) => line.startsWith('worktree '));
      const onBase = lines.some((line) => line === `branch refs/heads/${baseBranch}`);
      if (worktreeLine && onBase) {
        return path.resolve(worktreeLine.slice('worktree '.length));
      }
    }
  } catch {
    return repoDir;
  }
  return repoDir;
}

export async function hasValidGitHead(git: GitRunner, directory: string): Promise<boolean> {
  try {
    await git(directory, ['rev-parse', '--verify', 'HEAD']);
    return true;
  } catch {
    return false;
  }
}

export async function resolveCommonGitDir(git: GitRunner, directory: string): Promise<string | null> {
  try {
    const trimmed = (await git(directory, ['rev-parse', '--git-common-dir'])).trim();
    return trimmed.length === 0 ? null : path.resolve(directory, trimmed);
  } catch {
    return null;
  }
}

/**
 * Worktree de tarefa (`create_worktree`): fica em `<repositório>/worktrees/<tarefa>` e é do próprio
 * repositório que a contém. Nunca a pasta principal, nunca de outro repositório.
 */
export async function isTaskWorktreeOfOwnRepository(git: GitRunner, directory: string): Promise<boolean> {
  const commonGitDir = await resolveCommonGitDir(git, directory);
  if (!commonGitDir || path.basename(commonGitDir) !== '.git') {
    return false;
  }
  const [repository, real] = await Promise.all([path.dirname(commonGitDir), directory].map((dir) => fs.realpath(dir).catch(() => path.resolve(dir))));
  const relative = path.relative(repository ?? '', real ?? '').split(path.sep);
  return relative.length === 2 && relative[0] === 'worktrees' && (relative[1] ?? '').length > 0;
}
