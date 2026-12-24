import { isInsideDirectory, joinPath, normalizeDirectory, parentOf, sameDirectory } from '../../../shared';
import { MAX_SKIP_FOLDERS, normalizeSkipFolder, skipFoldersByRepository } from './SkipFolders';
import { type TaskTab, type TaskTabCheckout, type TaskTabRepositoryScope } from './TaskTab';
import {
  type CreateWorktreesRequest,
  isValidBranchName,
  MAX_WORKTREES_PER_CALL,
  type TabProject
} from './TabWorktreeGateway';

/** Pasta já pronta para uma aba nova (o "+" usa a do projeto; o `open_tab` pode trazer outra). */
export interface PreparedTabFolder {
  readonly workspaceDirectory: string;
  readonly branchName: string | null;
  readonly baseBranch: string | null;
  readonly isRootTab: boolean;
  /** Worktree que já existia: fechar a aba não a apaga. */
  readonly keepsWorktree: boolean;
  readonly checkouts: ReadonlyArray<TaskTabCheckout>;
  readonly repositories: ReadonlyArray<TaskTabRepositoryScope>;
}

/** Pedido de worktree vindo do Claude (`create_worktree` ou `open_tab` com `new_worktree`). */
export interface WorktreeWish {
  readonly task: string;
  readonly branchName?: string | undefined;
  readonly baseBranch?: string | undefined;
  readonly repositories?: ReadonlyArray<string> | undefined;
  /** Pastas pesadas que a worktree não baixa (relativas à pasta vinculada); ausente = baixa tudo. */
  readonly skipFolders?: ReadonlyArray<string> | undefined;
}

/** Pasta mãe: cada repositório com a branch de origem (a pedida, senão a marcada na aba) e as pastas dele. */
function repositoryChoices(tab: TaskTab, wish: WorktreeWish, paths: ReadonlyArray<string>): NonNullable<CreateWorktreesRequest['repositories']> {
  const scope = new Map(tab.repositories.map((item) => [item.repositoryPath, item.baseBranch]));
  const skips = skipFoldersByRepository(wish.skipFolders ?? [], paths);
  return paths.map((repositoryPath) => {
    const base = wish.baseBranch ?? scope.get(repositoryPath) ?? null;
    const skipFolders = skips.get(repositoryPath);
    return { repositoryPath, ...(base ? { baseBranch: base } : {}), ...(skipFolders ? { skipFolders } : {}) };
  });
}

/** Repositório único: as pastas como vieram (relativas a ele), já conferidas. */
function singleRepositorySkips(folders: ReadonlyArray<string> = []): { readonly skipFolders?: ReadonlyArray<string> } {
  if (folders.length > MAX_SKIP_FOLDERS) {
    throw new Error(`No máximo ${MAX_SKIP_FOLDERS} pastas para não baixar.`);
  }
  return folders.length > 0 ? { skipFolders: folders.map(normalizeSkipFolder) } : {};
}

/** A base segue a regra de nome de branch: local (`develop`) ou do servidor (`origin/develop`). */
function checkBaseName(base: string | undefined): void {
  if (base !== undefined && !isValidBranchName(base)) {
    throw new Error(`Nome de base inválido: "${base}". Use a branch local ("develop") ou a do servidor ("origin/develop").`);
  }
}

/**
 * Completa o pedido com o que a aba e o projeto já sabem: a branch de origem é a pedida, senão a da
 * aba, senão a principal do projeto; na pasta mãe, os repositórios marcados na aba.
 */
export function worktreeRequestFor(tab: TaskTab, project: TabProject, wish: WorktreeWish): CreateWorktreesRequest {
  const branchName = (wish.branchName ?? wish.task).trim();
  if (!isValidBranchName(branchName)) {
    throw new Error(`Nome de branch inválido: "${branchName}". Use letras, números, ".", "_", "-" e "/".`);
  }
  checkBaseName(wish.baseBranch);
  const paths = wish.repositories ?? tab.repositories.map((item) => item.repositoryPath);
  if (paths.length > MAX_WORKTREES_PER_CALL) {
    throw new Error(`No máximo ${MAX_WORKTREES_PER_CALL} repositórios por chamada.`);
  }
  const common = { projectRootPath: project.rootPath, task: wish.task, branchName, sharedPaths: project.sharedPaths };
  if (paths.length > 0) {
    return { ...common, repositories: repositoryChoices(tab, wish, paths) };
  }
  const base = wish.baseBranch ?? tab.baseBranch ?? project.mainBranches[0] ?? null;
  return { ...common, ...(base ? { baseBranch: base } : {}), ...singleRepositorySkips(wish.skipFolders) };
}

/** A aba de origem na mesma pasta; numa worktree, a aba nova não a apaga ao fechar. */
export function sameFolderAs(source: TaskTab): PreparedTabFolder {
  return {
    workspaceDirectory: source.workspaceDirectory,
    branchName: source.branchName,
    baseBranch: source.baseBranch,
    isRootTab: source.isRootTab,
    keepsWorktree: !source.isRootTab,
    checkouts: [],
    repositories: source.repositories
  };
}

/** Uma worktree já gravada na aba de origem (ou a pasta do ambiente que reúne as dela). */
export function sourceWorktreeFolder(source: TaskTab, project: TabProject, directory: string): PreparedTabFolder {
  const wanted = normalizeDirectory(directory);
  const exact = source.checkouts.find((checkout) => sameDirectory(checkout.directory, wanted));
  const environment =
    isInsideDirectory(parentOf(wanted), joinPath(project.rootPath, 'worktrees')) &&
    source.checkouts.some((checkout) => isInsideDirectory(checkout.directory, wanted));
  if (!exact && !environment) {
    const known = source.checkouts.map((checkout) => checkout.directory).join(', ') || 'nenhuma';
    throw new Error(`Essa pasta não é uma worktree da aba de origem. Worktrees dela: ${known}.`);
  }
  return {
    workspaceDirectory: wanted,
    branchName: exact?.branchName ?? null,
    baseBranch: exact?.baseBranch ?? null,
    isRootTab: false,
    keepsWorktree: true,
    checkouts: [],
    repositories: source.repositories
  };
}

/**
 * Cabeçalho curto do pedido da aba nova: de qual aba veio, as worktrees e branches dela e as pastas
 * que o Bento já liga em toda worktree (o Claude da aba nova não precisa refazer nada disso).
 */
export function handoffPrompt(source: TaskTab, prompt: string, sharedPaths: ReadonlyArray<string>): string {
  const worktrees = source.checkouts.map((checkout) => `${checkout.directory} (branch ${checkout.branchName}, de ${checkout.baseBranch ?? 'HEAD'})`);
  const lines = [
    `[Aba aberta pela aba "${source.title.value}" do Bento, que segue trabalhando na pasta ${source.workspaceDirectory}.]`,
    `Worktrees da aba de origem: ${worktrees.length > 0 ? worktrees.join('; ') : 'nenhuma'}.`,
    ...(sharedPaths.length > 0 ? [`Já ligados por symlink em toda worktree do Bento: ${sharedPaths.join(', ')}.`] : []),
    '',
    prompt.trim()
  ];
  return lines.join('\n');
}
