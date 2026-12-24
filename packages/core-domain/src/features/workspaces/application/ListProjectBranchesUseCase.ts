import { err, joinPath, ok, type Result } from '../../../shared';
import { type BranchInfo, type GitBranchGateway } from '../domain/GitBranchGateway';
import { normalizeSharedPaths } from '../domain/Project';
import { type ProjectNotFoundError, type WorkspaceNotFoundError } from '../domain/WorkspaceErrors';
import { type WorkspaceRepository } from '../domain/WorkspaceRepository';
import { findWorkspaceProject } from '../domain/findWorkspaceProject';

export interface ListProjectBranchesInput {
  readonly workspaceId: string;
  readonly projectId: string;
  /** Repositório filho da pasta mãe (caminho relativo); ausente = a própria pasta vinculada. */
  readonly repositoryPath?: string | undefined;
}

export interface ProjectBranchesDto {
  readonly branches: ReadonlyArray<BranchInfo>;
  /** Branches principais salvas que ainda existem no repositório. */
  readonly selected: ReadonlyArray<string>;
  /** Branches principais salvas que foram removidas do repositório. */
  readonly missing: ReadonlyArray<string>;
}

export type ListProjectBranchesError = WorkspaceNotFoundError | ProjectNotFoundError;

export class ListProjectBranchesUseCase {
  public constructor(
    private readonly repository: WorkspaceRepository,
    private readonly gitBranches: GitBranchGateway
  ) {}

  public async execute(
    input: ListProjectBranchesInput
  ): Promise<Result<ProjectBranchesDto, ListProjectBranchesError>> {
    const found = await findWorkspaceProject(this.repository, input.workspaceId, input.projectId);
    if (!found.ok) {
      return err(found.error);
    }
    const { project } = found.value;
    // Caminho do filho passa pela mesma limpeza das pastas enviadas: nada de `..` nem absoluto.
    const [child] = input.repositoryPath === undefined ? [] : normalizeSharedPaths([input.repositoryPath]);
    if (input.repositoryPath !== undefined && !child) {
      return ok({ branches: [], selected: [], missing: [] });
    }
    const saved = child ? project.settingsOf(child).mainBranches : project.mainBranches;
    const branches = await this.gitBranches.listBranches(child ? joinPath(project.path.value, child) : project.path.value);
    const existing = new Set(branches.map((branch) => branch.name));
    return ok({
      branches,
      selected: saved.filter((name) => existing.has(name)),
      missing: saved.filter((name) => !existing.has(name))
    });
  }
}
