import { err, ok, type Result } from '../../../shared';
import { type WorkspaceColor } from '../domain/WorkspaceColor';
import { InvalidWorkspaceOrderError, WorkspaceNotFoundError } from '../domain/WorkspaceErrors';
import { type WorkspaceRepository } from '../domain/WorkspaceRepository';
import { toWorkspaceDto, type WorkspaceDto } from './WorkspaceDto';

/** A ordem dos workspaces é a ordem em que estão gravados: vale para a tela, a Central de Agentes e a busca. */
export class ReorderWorkspacesUseCase {
  public constructor(private readonly repository: WorkspaceRepository) {}

  public async execute(input: { readonly orderedIds: ReadonlyArray<string> }): Promise<Result<ReadonlyArray<WorkspaceDto>, InvalidWorkspaceOrderError>> {
    const current = await this.repository.findAll();
    const known = new Set(current.map((workspace) => workspace.id));
    const unique = new Set(input.orderedIds);
    const sameSet = unique.size === input.orderedIds.length && unique.size === known.size && [...unique].every((id) => known.has(id));
    if (!sameSet) {
      return err(new InvalidWorkspaceOrderError());
    }
    await this.repository.saveOrder(input.orderedIds);
    const byId = new Map(current.map((workspace) => [workspace.id, workspace]));
    return ok(input.orderedIds.flatMap((id) => {
      const workspace = byId.get(id);
      return workspace ? [toWorkspaceDto(workspace)] : [];
    }));
  }
}

export class SetWorkspaceColorUseCase {
  public constructor(private readonly repository: WorkspaceRepository) {}

  public async execute(input: { readonly workspaceId: string; readonly color: WorkspaceColor | null }): Promise<Result<WorkspaceDto, WorkspaceNotFoundError>> {
    const workspace = await this.repository.findById(input.workspaceId);
    if (!workspace) {
      return err(new WorkspaceNotFoundError(input.workspaceId));
    }
    workspace.setColor(input.color);
    await this.repository.save(workspace);
    return ok(toWorkspaceDto(workspace));
  }
}
