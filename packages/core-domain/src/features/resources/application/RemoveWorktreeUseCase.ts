import { sameDirectory } from '../../../shared';
import { type WorktreeRemovalGateway } from '../domain/ResourcePorts';
import { type ProjectResourcesReader } from './GetProjectResourcesUseCase';

/**
 * Apaga uma worktree do projeto da aba pela tela Recursos. Nunca a raiz nem uma pasta com aba aberta
 * (essa sai pelo X da aba); com alteração não commitada, só com `force` (R20). A branch fica.
 */
export class RemoveWorktreeUseCase {
  public constructor(
    private readonly resources: ProjectResourcesReader,
    private readonly removal: WorktreeRemovalGateway
  ) {}

  public async execute(tabId: string, directory: string, force: boolean): Promise<void> {
    const { worktrees } = await this.resources.execute(tabId, { measureDisk: false });
    const worktree = worktrees.find((item) => sameDirectory(item.directory, directory));
    if (!worktree) {
      throw new Error('Essa pasta não é uma worktree deste projeto.');
    }
    if (worktree.isRoot) {
      throw new Error('A raiz do projeto não é apagada pela tela Recursos.');
    }
    if (worktree.tabTitles.length > 0) {
      throw new Error('Essa worktree tem aba aberta. Feche a aba no X para apagá-la.');
    }
    if (worktree.dirty && !force) {
      throw new Error('A worktree tem alterações não commitadas. Confirme para apagar mesmo assim.');
    }
    await this.removal.remove(worktree.directory, { force });
  }
}
