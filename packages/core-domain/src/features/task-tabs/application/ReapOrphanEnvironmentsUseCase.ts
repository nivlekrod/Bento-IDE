import { isInsideDirectory, pathKey } from '../../../shared';
import { type EnvironmentGateway } from '../domain/EnvironmentGateway';
import { type TaskTabRepository } from '../domain/TaskTabRepository';

/**
 * Na abertura do Bento: ambientes da pasta mãe que nenhuma aba registrada usa (o app caiu no meio
 * da criação). A pasta vinculada vem da aba raiz, que sempre existe antes de qualquer ambiente.
 */
export class ReapOrphanEnvironmentsUseCase {
  public constructor(
    private readonly repository: TaskTabRepository,
    private readonly environments: EnvironmentGateway
  ) {}

  /** Devolve as pastas de ambiente apagadas. */
  public async execute(): Promise<ReadonlyArray<string>> {
    const tabs = await this.repository.findAll();
    const used = new Set(tabs.map((tab) => pathKey(tab.workspaceDirectory)));
    // Ambiente criado pelo `create_worktree` fica nos checkouts de uma aba da pasta do projeto.
    const checkouts = tabs.flatMap((tab) => tab.checkouts.map((checkout) => checkout.directory));
    const inUse = (dir: string) => used.has(pathKey(dir)) || checkouts.some((directory) => isInsideDirectory(directory, dir));
    const roots = new Set(tabs.filter((tab) => tab.isRootTab).map((tab) => tab.workspaceDirectory));
    const discarded: string[] = [];
    for (const root of roots) {
      const orphans = (await this.environments.listEnvironments(root)).filter((dir) => !inUse(dir));
      for (const orphan of orphans) {
        if (await this.environments.discard(orphan)) {
          discarded.push(orphan);
        }
      }
    }
    return discarded;
  }
}
