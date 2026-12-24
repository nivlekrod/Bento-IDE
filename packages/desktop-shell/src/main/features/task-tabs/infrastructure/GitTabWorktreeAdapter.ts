import fs from 'node:fs/promises';
import path from 'node:path';
import {
  type CreatedWorktrees,
  type CreateWorktreesRequest,
  type EnvironmentGateway,
  sameDirectory,
  type TabWorktreeGateway,
  worktreeFolderName,
  type WorktreeGateway
} from '@bento/core-domain';
import { environmentDirectoryOf } from '../../../shared/environmentDirectory';
import { type GitRunner } from '../../../shared/gitRunner';
import { type SharedFiles } from '../../../shared/sharedFiles';
import { addExcludeEntries } from './GitInfoExclude';
import { applyWorktreeSetup } from './WorktreeSetup';
import { hasValidGitHead, resolveCommonGitDir } from './gitRepoQueries';

/** A pasta das worktrees fica dentro do projeto, mas fora do git dele. */
const WORKTREES_EXCLUDE = '/worktrees/';

/**
 * Worktrees do `create_worktree`/`open_tab`, sempre em `<projeto>/worktrees/<tarefa>`: dentro da pasta
 * da aba (o explorador do Theia já mostra e o Claude edita sem pedir permissão por arquivo) e fora do
 * git pelo `.git/info/exclude`. Repositório único: a própria worktree; pasta mãe: o ambiente com uma
 * por repositório. Links e `.env` do projeto entram sozinhos (`applyWorktreeSetup`).
 */
export class GitTabWorktreeAdapter implements TabWorktreeGateway {
  public constructor(
    private readonly worktrees: WorktreeGateway,
    private readonly environments: EnvironmentGateway,
    private readonly git: GitRunner,
    private readonly files: SharedFiles
  ) {}

  public async create(request: CreateWorktreesRequest): Promise<CreatedWorktrees> {
    const root = await fs.realpath(request.projectRootPath);
    await this.checkBranchName(root, request.branchName);
    const folder = worktreeFolderName(request.task);
    const directory = environmentDirectoryOf(root, folder);
    if (await fs.lstat(directory).then(() => true, () => false)) {
      throw new Error(`Já existe a pasta worktrees/${folder}. Use outro nome de tarefa.`);
    }
    const created = (request.repositories ?? []).length > 0 ? await this.createEnvironment(root, folder, request) : await this.createSingle(root, directory, request);
    await this.excludeWorktreesFolder(root);
    return created;
  }

  public async discard(created: CreatedWorktrees): Promise<void> {
    for (const checkout of created.checkouts) {
      await this.worktrees.remove(checkout.directory, checkout.branchName).catch(() => undefined);
    }
  }

  public async setup(projectRootPath: string, directory: string, sharedPaths: ReadonlyArray<string>): Promise<void> {
    await applyWorktreeSetup({ git: this.git, files: this.files }, { projectRootPath, sharedPaths }, directory);
  }

  private async createSingle(root: string, directory: string, request: CreateWorktreesRequest): Promise<CreatedWorktrees> {
    if (!(await hasValidGitHead(this.git, root))) {
      throw new Error('A pasta do projeto não é um repositório git com commits. Na pasta mãe, diga os repositórios (repositories).');
    }
    const result = await this.worktrees.provision({
      projectRootPath: root,
      projectSlug: '',
      tabSlug: path.basename(directory),
      isRootTab: false,
      targetDirectory: directory,
      branchName: request.branchName,
      ...(request.baseBranch ? { baseBranch: request.baseBranch } : {}),
      ...(request.sharedPaths ? { sharedPaths: request.sharedPaths } : {}),
      ...(request.skipFolders ? { skipFolders: request.skipFolders } : {})
    });
    const checkout = { repositoryPath: '.', directory: result.workspaceDirectory, branchName: request.branchName, baseBranch: result.baseBranch ?? null };
    return { directory: result.workspaceDirectory, checkouts: [checkout], ...(result.skipped ? { skipped: result.skipped } : {}), ...(result.notices ? { notices: result.notices } : {}) };
  }

  private async createEnvironment(root: string, folder: string, request: CreateWorktreesRequest): Promise<CreatedWorktrees> {
    const environment = await this.environments.provision({
      projectRootPath: root,
      environmentSlug: folder,
      repositories: request.repositories ?? [],
      branchName: request.branchName,
      ...(request.sharedPaths ? { sharedPaths: request.sharedPaths } : {})
    });
    const extras = { ...(environment.skipped ? { skipped: environment.skipped } : {}), ...(environment.notices ? { notices: environment.notices } : {}) };
    return { directory: environment.environmentDirectory, checkouts: environment.checkouts, ...extras };
  }

  /** O `git check-ref-format` decide o que é nome de branch válido (o domínio já barrou o óbvio). */
  private async checkBranchName(root: string, branchName: string): Promise<void> {
    await this.git(root, ['check-ref-format', '--branch', branchName]).catch(() => {
      throw new Error(`Nome de branch inválido: "${branchName}".`);
    });
  }

  /** Projeto que também é repositório: `worktrees/` sai do `git status` dele (pasta mãe sem git: nada a fazer). */
  private async excludeWorktreesFolder(root: string): Promise<void> {
    const topLevel = await this.git(root, ['rev-parse', '--show-toplevel']).then((out) => out.trim(), () => null);
    const commonGitDir = topLevel && sameDirectory(topLevel, root) ? await resolveCommonGitDir(this.git, root) : null;
    if (commonGitDir) {
      await addExcludeEntries(commonGitDir, [WORKTREES_EXCLUDE]).catch(() => undefined);
    }
  }
}
