import fs from 'node:fs/promises';
import path from 'node:path';
import { type EnvironmentInfo, type EnvironmentInventoryGateway, type ProjectInventory, sameDirectory } from '@bento/core-domain';
import { ENVIRONMENT_MARKER, listEnvironmentCheckouts } from '../../../shared/environmentDirectory';
import { type GitRunner } from '../../../shared/gitRunner';
import { projectRootOf } from '../../task-tabs';

export interface PorcelainWorktree {
  readonly directory: string;
  readonly branchName: string | null;
}

/** Saída de `git worktree list --porcelain`: pasta e branch (null se destacada). */
export function parseWorktreePorcelain(output: string): PorcelainWorktree[] {
  return output.split(/\n\s*\n/).flatMap((block) => {
    const directory = /^worktree (.+)$/m.exec(block)?.[1];
    const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? null;
    return directory ? [{ directory, branchName: branch }] : [];
  });
}

async function isDirectory(target: string): Promise<boolean> {
  return (await fs.stat(target).catch(() => null))?.isDirectory() ?? false;
}

/**
 * Ambientes de um projeto, só lendo: a raiz, as worktrees git dela, as pastas de ambiente
 * (`<raiz>/worktrees/*` com a marca, para quem tem vários repositórios) e as pastas das abas.
 */
export class GitWorktreeInventoryAdapter implements EnvironmentInventoryGateway {
  public constructor(private readonly runGit: GitRunner) {}

  public async inventory(workspaceDirectory: string, tabDirectories: ReadonlyArray<string>): Promise<ProjectInventory> {
    const projectRoot = await projectRootOf(workspaceDirectory);
    const fromGit = await this.listGitWorktrees(projectRoot);
    const branches = new Map(fromGit.map((item) => [item.directory, item.branchName]));
    const candidates = [projectRoot, ...fromGit.map((item) => item.directory), ...(await this.environmentFolders(projectRoot)), ...tabDirectories];
    const unique = [...new Set(candidates.map((dir) => path.resolve(dir)))];
    const existing = (await Promise.all(unique.map(async (dir) => ((await isDirectory(dir)) ? dir : null)))).filter(
      (dir): dir is string => dir !== null
    );
    const environments = await Promise.all(existing.map((dir) => this.describe(dir, projectRoot, branches)));
    return { projectRoot, environments: environments.sort((left, right) => Number(right.isRoot) - Number(left.isRoot) || left.directory.localeCompare(right.directory)) };
  }

  private async describe(directory: string, projectRoot: string, branches: ReadonlyMap<string, string | null>): Promise<EnvironmentInfo> {
    const checkouts = await listEnvironmentCheckouts(directory);
    // Ambiente com vários repositórios: pendente se qualquer um deles tiver alteração.
    const repos = checkouts.length > 0 ? checkouts.map((relative) => path.join(directory, relative)) : [directory];
    const dirty = (await Promise.all(repos.map((repo) => this.isDirty(repo)))).some(Boolean);
    const branchName = branches.has(directory) ? (branches.get(directory) ?? null) : await this.branchOf(repos[0] ?? directory);
    return { directory, branchName, dirty, isRoot: sameDirectory(directory, projectRoot) };
  }

  private async git(cwd: string, args: ReadonlyArray<string>): Promise<string | null> {
    try {
      return await this.runGit(cwd, args, { timeout: 10_000, maxBuffer: 8 * 1024 * 1024 });
    } catch {
      return null;
    }
  }

  private async listGitWorktrees(projectRoot: string): Promise<PorcelainWorktree[]> {
    const listed = parseWorktreePorcelain((await this.git(projectRoot, ['worktree', 'list', '--porcelain'])) ?? '');
    return listed.map((item) => ({ ...item, directory: path.resolve(item.directory) }));
  }

  private async environmentFolders(projectRoot: string): Promise<string[]> {
    const base = path.join(projectRoot, 'worktrees');
    const entries = await fs.readdir(base, { withFileTypes: true }).catch(() => []);
    const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(base, entry.name));
    const marked = await Promise.all(
      folders.map(async (dir) => ((await fs.stat(path.join(dir, ENVIRONMENT_MARKER)).catch(() => null)) ? dir : null))
    );
    return marked.filter((dir): dir is string => dir !== null);
  }

  private async isDirty(repo: string): Promise<boolean> {
    const status = await this.git(repo, ['status', '--porcelain']);
    return status !== null && status.trim().length > 0;
  }

  private async branchOf(repo: string): Promise<string | null> {
    // Funciona também em branch sem commit; HEAD destacado devolve vazio.
    const name = (await this.git(repo, ['symbolic-ref', '--short', '-q', 'HEAD']))?.trim();
    return name || null;
  }
}
