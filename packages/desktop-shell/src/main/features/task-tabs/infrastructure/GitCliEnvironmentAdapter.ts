import fs from 'node:fs/promises';
import path from 'node:path';
import {
  type EnvironmentGateway,
  type EnvironmentRepositoryChoice,
  type ProvisionEnvironmentRequest,
  type ProvisionEnvironmentResult,
  sameDirectory,
  type SkippedFolder,
  type TaskTabCheckout,
  type WorktreeGateway
} from '@bento/core-domain';
import {
  createEnvironmentDirectory,
  environmentDirectoryOf,
  ENVIRONMENT_MARKER,
  isInsideEnvironmentsFolder,
  listEnvironmentCheckouts,
  removeEnvironmentIfEmpty
} from '../../../shared/environmentDirectory';
import { type GitRunner } from '../../../shared/gitRunner';
import { type SharedFiles } from '../../../shared/sharedFiles';
import { AUTOMATIC_CLAUDE_PATHS, copiedNotices, linkProjectSharedPaths } from './SharedPathsLinker';

/**
 * Ambiente da pasta mãe: `<pasta>/worktrees/<ambiente>/<repo>`, uma worktree por repositório escolhido,
 * cada uma criada pelo mesmo `provision` da aba de repositório único.
 */
export class GitCliEnvironmentAdapter implements EnvironmentGateway {
  public constructor(
    private readonly worktrees: WorktreeGateway,
    private readonly git: GitRunner,
    private readonly files: SharedFiles
  ) {}

  public async provision(request: ProvisionEnvironmentRequest): Promise<ProvisionEnvironmentResult> {
    const root = await fs.realpath(request.projectRootPath);
    const environmentDirectory = environmentDirectoryOf(root, request.environmentSlug);
    await createEnvironmentDirectory(environmentDirectory, request.environmentSlug);
    const checkouts: TaskTabCheckout[] = [];
    const skipped: SkippedFolder[] = [];
    const notices: string[] = [];
    try {
      // Em paralelo (repositórios diferentes); falha em um desfaz os que ficaram prontos.
      const settled = await Promise.allSettled(
        request.repositories.map((choice) => this.provisionCheckout(root, environmentDirectory, { slug: request.environmentSlug, branchName: request.branchName }, choice))
      );
      checkouts.push(...settled.flatMap((item) => (item.status === 'fulfilled' ? [item.value.checkout] : [])));
      skipped.push(...settled.flatMap((item) => (item.status === 'fulfilled' ? item.value.skipped : [])));
      notices.push(...settled.flatMap((item) => (item.status === 'fulfilled' ? item.value.notices : [])));
      const failed = settled.find((item): item is PromiseRejectedResult => item.status === 'rejected');
      if (failed) {
        throw failed.reason;
      }
      const shared = [...AUTOMATIC_CLAUDE_PATHS, ...(request.sharedPaths ?? [])];
      notices.push(...copiedNotices((await linkProjectSharedPaths(this.files, root, environmentDirectory, shared)).copied));
    } catch (error) {
      await this.undo(checkouts, environmentDirectory);
      throw error;
    }
    return { environmentDirectory, checkouts, ...(skipped.length > 0 ? { skipped } : {}), ...(notices.length > 0 ? { notices } : {}) };
  }

  public async unsharedCommits(checkouts: ReadonlyArray<TaskTabCheckout>): Promise<ReadonlyArray<string>> {
    const flagged: string[] = [];
    for (const checkout of checkouts) {
      const args = ['rev-list', '--count', checkout.branchName, '--not', `--exclude=${checkout.branchName}`, '--branches', '--remotes'];
      const count = await this.git(checkout.directory, args)
        .then((stdout) => Number(stdout.trim()))
        .catch(() => 0);
      if (count > 0) {
        flagged.push(checkout.repositoryPath);
      }
    }
    return flagged;
  }

  public async listEnvironments(projectRootPath: string): Promise<ReadonlyArray<string>> {
    // Mesmo caminho real da criação: é com ele que a aba registra a pasta do ambiente.
    const root = await fs.realpath(projectRootPath).catch(() => null);
    if (!root) {
      return [];
    }
    const folder = path.dirname(environmentDirectoryOf(root, 'x'));
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
    const marked = await Promise.all(
      entries
        .filter((entry) => entry.isDirectory())
        .map(async (entry) => {
          const dir = path.join(folder, entry.name);
          return (await fs.lstat(path.join(dir, ENVIRONMENT_MARKER)).catch(() => null))?.isFile() ? dir : null;
        })
    );
    return marked.filter((dir): dir is string => dir !== null);
  }

  public async discard(environmentDirectory: string): Promise<boolean> {
    for (const checkout of await listEnvironmentCheckouts(environmentDirectory)) {
      const directory = path.join(environmentDirectory, checkout);
      if (!(await this.worktrees.hasUncommittedChanges(directory))) {
        const branch = await this.git(directory, ['branch', '--show-current']).then((out) => out.trim(), () => '');
        // Só a branch interna do Bento sai junto; qualquer outra fica.
        await this.worktrees.remove(directory, branch.startsWith('bento/') ? branch : null);
      }
    }
    // A remoção da última worktree já apaga a pasta do ambiente quando ela fica vazia.
    const stillThere = await fs.lstat(environmentDirectory).then(() => true, () => false);
    return !stillThere || removeEnvironmentIfEmpty(this.files, environmentDirectory);
  }

  private async provisionCheckout(
    root: string,
    environmentDirectory: string,
    names: { readonly slug: string; readonly branchName?: string | undefined },
    choice: EnvironmentRepositoryChoice
  ): Promise<{ readonly checkout: TaskTabCheckout; readonly skipped: ReadonlyArray<SkippedFolder>; readonly notices: ReadonlyArray<string> }> {
    const repositoryDir = await this.childRepository(root, choice.repositoryPath);
    const relative = path.relative(root, repositoryDir);
    const result = await this.worktrees.provision({
      projectRootPath: repositoryDir,
      projectSlug: '',
      tabSlug: names.slug,
      isRootTab: false,
      targetDirectory: path.join(environmentDirectory, relative),
      ...(names.branchName ? { branchName: names.branchName } : {}),
      ...(choice.baseBranch ? { baseBranch: choice.baseBranch } : {}),
      ...(choice.skipFolders ? { skipFolders: choice.skipFolders } : {})
    });
    if (result.branchName === null) {
      throw new Error(`${relative}: repositório sem commits, não dá para criar worktree.`);
    }
    const repositoryPath = relative.split(path.sep).join('/');
    const checkout = { repositoryPath, directory: result.workspaceDirectory, branchName: result.branchName, baseBranch: result.baseBranch ?? null };
    const notices = (result.notices ?? []).map((notice) => `${repositoryPath}: ${notice}`);
    return { checkout, skipped: (result.skipped ?? []).map((item) => ({ ...item, path: `${repositoryPath}/${item.path}` })), notices };
  }

  /** O filho precisa ser um repositório próprio dentro da pasta vinculada e fora de `worktrees/`. */
  private async childRepository(root: string, repositoryPath: string): Promise<string> {
    const real = await fs.realpath(path.resolve(root, repositoryPath)).catch(() => null);
    const relative = real ? path.relative(root, real) : '';
    const inside =
      relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative) && !isInsideEnvironmentsFolder(relative);
    const topLevel = inside && real
      ? await this.git(real, ['rev-parse', '--show-toplevel']).then((out) => out.trim()).catch(() => null)
      : null;
    if (!real || !topLevel || !sameDirectory(topLevel, real)) {
      throw new Error(`"${repositoryPath}" não é um repositório da pasta vinculada.`);
    }
    return real;
  }

  /** Desfaz só o que esta criação fez: as worktrees novas, as `bento/...` delas e a pasta do ambiente. */
  private async undo(checkouts: ReadonlyArray<TaskTabCheckout>, environmentDirectory: string): Promise<void> {
    for (const checkout of checkouts) {
      await this.worktrees.remove(checkout.directory, checkout.branchName).catch(() => undefined);
    }
    await removeEnvironmentIfEmpty(this.files, environmentDirectory);
  }
}
