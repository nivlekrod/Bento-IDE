import fs from 'node:fs/promises';
import path from 'node:path';
import { type ExistingWorktree, type ExistingWorktreeFinder, sameDirectory } from '@bento/core-domain';
import { type GitRunner } from '../../../shared/gitRunner';

/** Pastas e branches do `git worktree list --porcelain` (a primeira é a raiz). */
export function parseWorktreeList(output: string): ExistingWorktree[] {
  return output
    .split('\n\n')
    .map((block) => block.split('\n'))
    .flatMap((lines) => {
      const directory = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
      const branch = lines.find((line) => line.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length) ?? null;
      return directory ? [{ directory, branchName: branch }] : [];
    });
}

/** Confere no Git que a pasta é uma worktree do projeto (nunca a raiz) antes de abrir uma aba nela. */
export class GitExistingWorktreeFinder implements ExistingWorktreeFinder {
  public constructor(private readonly git: GitRunner) {}

  public async find(projectRootPath: string, directory: string): Promise<ExistingWorktree | null> {
    const [root, wanted] = await Promise.all([realpath(projectRootPath), realpath(directory)]);
    const listing = await this.git(projectRootPath, ['worktree', 'list', '--porcelain']).catch(() => '');
    const worktrees = parseWorktreeList(listing);
    for (const worktree of worktrees.slice(1)) {
      if (sameDirectory(await realpath(worktree.directory), wanted) && !sameDirectory(wanted, root)) {
        return { ...worktree, directory: path.resolve(worktree.directory) };
      }
    }
    return null;
  }
}

function realpath(directory: string): Promise<string> {
  return fs.realpath(directory).catch(() => path.resolve(directory));
}
