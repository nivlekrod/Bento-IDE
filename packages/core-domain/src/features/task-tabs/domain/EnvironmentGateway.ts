import { type SkippedFolder } from './SkipFolders';
import { type TaskTabCheckout } from './TaskTab';

/** Repositório filho escolhido no "+": caminho relativo à pasta vinculada e branch de origem. */
export interface EnvironmentRepositoryChoice {
  readonly repositoryPath: string;
  /** Ausente = branch atual do repositório. */
  readonly baseBranch?: string;
  /** Pastas do repositório (relativas a ele) que a worktree não baixa. */
  readonly skipFolders?: ReadonlyArray<string>;
}

export interface ProvisionEnvironmentRequest {
  readonly projectRootPath: string;
  readonly environmentSlug: string;
  readonly repositories: ReadonlyArray<EnvironmentRepositoryChoice>;
  /** Pastas/arquivos da pasta vinculada ligados na raiz do ambiente. */
  readonly sharedPaths?: ReadonlyArray<string>;
  /** Branch nova com este nome em cada repositório (`create_worktree`); ausente = `bento/<ambiente>`. */
  readonly branchName?: string;
}

export interface ProvisionEnvironmentResult {
  readonly environmentDirectory: string;
  readonly checkouts: ReadonlyArray<TaskTabCheckout>;
  /** Pastas que ficaram fora, com o repositório na frente do caminho. */
  readonly skipped?: ReadonlyArray<SkippedFolder>;
  /** Avisos que a pessoa precisa ver (ex.: base do servidor sem atualizar porque ele não respondeu). */
  readonly notices?: ReadonlyArray<string>;
}

/** Ambiente da pasta mãe: uma worktree por repositório escolhido, numa pasta só. */
export interface EnvironmentGateway {
  /** Tudo ou nada: se um repositório falhar, desfaz as worktrees já criadas e lança o erro. */
  provision(request: ProvisionEnvironmentRequest): Promise<ProvisionEnvironmentResult>;
  /** Repositórios cuja `bento/...` tem commits que não estão em nenhuma outra branch. */
  unsharedCommits(checkouts: ReadonlyArray<TaskTabCheckout>): Promise<ReadonlyArray<string>>;
  /** Pastas de ambiente (com a marca) dentro da pasta vinculada. */
  listEnvironments(projectRootPath: string): Promise<ReadonlyArray<string>>;
  /**
   * Apaga um ambiente que nenhuma aba usa (o app caiu no meio da criação): worktrees limpas e as
   * `bento/...` delas saem; worktree suja fica. Devolve true se a pasta do ambiente sumiu.
   */
  discard(environmentDirectory: string): Promise<boolean>;
}
