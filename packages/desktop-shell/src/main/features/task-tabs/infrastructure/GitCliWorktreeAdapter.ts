import fs from 'node:fs/promises';
import path from 'node:path';
import {
  type ProvisionWorktreeRequest,
  type ProvisionWorktreeResult,
  type SkippedFolder,
  type WorktreeGateway
} from '@bento/core-domain';
import { type GitRunner } from '../../../shared/gitRunner';
import { type SharedFiles } from '../../../shared/sharedFiles';
import { type WorktreeRemover } from '../../../shared/worktreeRemover';
import { findEnvironmentRoot, removeEnvironmentIfEmpty } from '../../../shared/environmentDirectory';
import { removeExcludeEntries } from './GitInfoExclude';
import { unlinkProjectSharedPaths } from './SharedPathsLinker';
import { resolveBaseStartPoint } from './baseStartPoint';
import { checkoutWithoutFolders, skippedFolderSizes } from './SparseCheckout';
import { applyWorktreeSetup } from './WorktreeSetup';
import {
  currentBranchName,
  hasValidGitHead,
  isTaskWorktreeOfOwnRepository,
  refExists,
  resolveCommonGitDir
} from './gitRepoQueries';

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.lstat(targetPath);
    return true;
  } catch {
    return false;
  }
}

export class GitCliWorktreeAdapter implements WorktreeGateway {
  public constructor(
    private readonly worktreesRoot: string,
    private readonly git: GitRunner,
    private readonly remover: WorktreeRemover,
    private readonly files: SharedFiles
  ) {}

  public async provision(
    request: ProvisionWorktreeRequest
  ): Promise<ProvisionWorktreeResult> {
    if (request.isRootTab) {
      return { workspaceDirectory: request.projectRootPath, branchName: null };
    }

    const hasGitHead = await hasValidGitHead(this.git, request.projectRootPath);
    if (!hasGitHead) {
      return { workspaceDirectory: request.projectRootPath, branchName: null };
    }

    const targetDir =
      request.targetDirectory ?? path.join(this.worktreesRoot, request.projectSlug, request.tabSlug);
    await fs.mkdir(path.dirname(targetDir), { recursive: true });
    const branchName = request.branchName ?? `bento/${request.tabSlug}`;
    if (request.branchName && (await refExists(this.git, request.projectRootPath, `refs/heads/${branchName}`))) {
      throw new Error(`A branch "${branchName}" já existe. Escolha outro nome (ou abra a worktree dela pela tela Recursos).`);
    }

    const start = request.baseBranch
      ? await resolveBaseStartPoint(this.git, request.projectRootPath, request.baseBranch)
      : { ref: 'HEAD', notice: undefined };

    const skipped = await this.addWorktree(request, { targetDir, branchName, startPoint: start.ref });
    try {
      return await this.prepareWorktree(request, { targetDir, branchName, startNotice: start.notice }, skipped);
    } catch (error) {
      await this.discardFreshWorktree(request.projectRootPath, targetDir, branchName);
      throw error;
    }
  }

  /**
   * `git worktree add` da branch nova. Com pastas para não baixar, confere antes que elas existem (e
   * mede) e cria sem escrever os arquivos (`--no-checkout`): o sparse checkout escreve depois.
   */
  private async addWorktree(
    request: ProvisionWorktreeRequest,
    target: { readonly targetDir: string; readonly branchName: string; readonly startPoint: string }
  ): Promise<ReadonlyArray<SkippedFolder>> {
    const skipFolders = request.skipFolders ?? [];
    const skipped = skipFolders.length > 0 ? await skippedFolderSizes(this.git, request.projectRootPath, target.startPoint, skipFolders) : [];
    const noCheckout = skipped.length > 0 ? ['--no-checkout'] : [];
    await this.git(request.projectRootPath, ['worktree', 'add', ...noCheckout, '-b', target.branchName, target.targetDir, target.startPoint]);
    return skipped;
  }

  /** Worktree criada nesta mesma chamada e que não ficou pronta: nada do usuário está nela. */
  private async discardFreshWorktree(repoDir: string, targetDir: string, branchName: string): Promise<void> {
    try {
      await this.remover.removeWorktree(repoDir, targetDir, { force: true });
    } catch {
      await this.remover.removeFolder(targetDir);
      await this.git(repoDir, ['worktree', 'prune']).catch(() => '');
    }
    await this.deleteBranchQuietly(repoDir, branchName);
  }

  private async prepareWorktree(
    request: ProvisionWorktreeRequest,
    target: { readonly targetDir: string; readonly branchName: string; readonly startNotice: string | undefined },
    skipped: ReadonlyArray<SkippedFolder>
  ): Promise<ProvisionWorktreeResult> {
    if (skipped.length > 0) {
      await checkoutWithoutFolders(this.git, target.targetDir, skipped.map((item) => item.path));
    }
    // A branch atual não depende dos arquivos: sai junto.
    const baseBranchPromise = request.baseBranch ?? currentBranchName(this.git, request.projectRootPath);
    const setupNotices = await applyWorktreeSetup({ git: this.git, files: this.files }, request, target.targetDir);
    const notices = target.startNotice ? [target.startNotice, ...setupNotices] : setupNotices;
    const result = { workspaceDirectory: target.targetDir, branchName: target.branchName, baseBranch: await baseBranchPromise };
    return { ...result, ...(skipped.length > 0 ? { skipped } : {}), ...(notices.length > 0 ? { notices } : {}) };
  }


  public async hasUncommittedChanges(workspaceDirectory: string): Promise<boolean> {
    if (!(await pathExists(workspaceDirectory))) {
      return false;
    }

    try {
      const stdout = await this.git(workspaceDirectory, ['status', '--porcelain']);
      return stdout.trim().length > 0;
    } catch {
      return false;
    }
  }

  /**
   * Só remove na área gerenciada, dentro de pasta de ambiente com a marca `.bento-ambiente` ou na
   * `worktrees/<tarefa>` do próprio repositório (`create_worktree`).
   */
  public async remove(
    workspaceDirectory: string,
    branchName: string | null
  ): Promise<void> {
    const environmentRoot = await findEnvironmentRoot(workspaceDirectory);
    const ownTask = await isTaskWorktreeOfOwnRepository(this.git, workspaceDirectory);
    if (!this.isManagedWorktreePath(workspaceDirectory) && !environmentRoot && !ownTask) {
      return;
    }
    if (await pathExists(workspaceDirectory)) {
      await this.removeExisting(workspaceDirectory, branchName, environmentRoot === null);
    }
    if (environmentRoot) {
      await removeEnvironmentIfEmpty(this.files, environmentRoot);
    }
  }

  /** `allowPlainDelete`: pasta sem Git só é apagada na área gerenciada, nunca dentro da pasta vinculada. */
  private async removeExisting(
    workspaceDirectory: string,
    branchName: string | null,
    allowPlainDelete: boolean
  ): Promise<void> {
    const commonGitDir = await resolveCommonGitDir(this.git, workspaceDirectory);
    if (commonGitDir) {
      const mainRepoDir = path.dirname(commonGitDir);
      await this.remover.removeWorktree(mainRepoDir, workspaceDirectory, { force: true });
      if (branchName) {
        await this.deleteBranchQuietly(mainRepoDir, branchName);
      }
      return;
    }
    if (allowPlainDelete) {
      await this.remover.removeFolder(workspaceDirectory);
    }
  }

  private isManagedWorktreePath(targetDir: string): boolean {
    const resolvedRoot = path.resolve(this.worktreesRoot);
    const resolvedTarget = path.resolve(targetDir);
    const relative = path.relative(resolvedRoot, resolvedTarget);
    return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative);
  }

  public async unlinkSharedPaths(
    projectRootPath: string,
    workspaceDirectories: ReadonlyArray<string>,
    paths: ReadonlyArray<string>
  ): Promise<number> {
    const removed = await unlinkProjectSharedPaths(this.files, projectRootPath, workspaceDirectories, paths);
    const commonGitDir = await resolveCommonGitDir(this.git, projectRootPath);
    if (commonGitDir) {
      await removeExcludeEntries(commonGitDir, paths.map((item) => `/${item}`));
    }
    return removed;
  }

  private async deleteBranchQuietly(repoDir: string, branchName: string): Promise<void> {
    try {
      await this.git(repoDir, ['branch', '-D', branchName]);
    } catch {
      // Branch já removida ou inexistente
    }
  }
}
