import {
  Workspace,
  type WorkspaceRepository,
  type StoredWorkspaceSnapshot
} from '@bento/core-domain';
import {
  type WorkspaceRegistryFile,
  workspaceRegistryFileSchema
} from './WorkspaceRegistrySchema';
import { isFileNotFound } from '../../../shared/fsErrors';
import { MtimeCachedJsonFile } from '../../../shared/cachedJsonFile';

function snapshotsOf(raw: unknown): ReadonlyArray<StoredWorkspaceSnapshot> {
  return workspaceRegistryFileSchema
    .parse(raw)
    .workspaces.map(({ color, reminders, ...rest }) => ({ ...rest, ...(color ? { color } : {}), ...(reminders?.length ? { reminders } : {}) }));
}

/** `registry.json` em memória, relido só quando muda no disco. */
export class JsonFileWorkspaceRepository implements WorkspaceRepository {
  private readonly file: MtimeCachedJsonFile<ReadonlyArray<StoredWorkspaceSnapshot>>;

  public constructor(private readonly filePath: string) {
    this.file = new MtimeCachedJsonFile(filePath, snapshotsOf);
  }

  public async findAll(): Promise<ReadonlyArray<Workspace>> {
    const snapshots = await this.readSnapshots();
    return snapshots.map((snapshot) => this.rehydrateOrThrow(snapshot));
  }

  public async findById(workspaceId: string): Promise<Workspace | null> {
    const workspaces = await this.findAll();
    return workspaces.find((workspace) => workspace.id === workspaceId) ?? null;
  }

  public async save(workspace: Workspace): Promise<void> {
    const snapshots = await this.readSnapshots();
    const updatedSnapshot = workspace.toSnapshot();
    const existingIndex = snapshots.findIndex((item) => item.id === workspace.id);

    const nextSnapshots =
      existingIndex === -1
        ? [...snapshots, updatedSnapshot]
        : snapshots.map((item, idx) => (idx === existingIndex ? updatedSnapshot : item));

    await this.writeAtomically({ version: 1, workspaces: nextSnapshots });
  }

  public async delete(workspaceId: string): Promise<void> {
    const snapshots = await this.readSnapshots();
    const nextSnapshots = snapshots.filter((item) => item.id !== workspaceId);
    await this.writeAtomically({ version: 1, workspaces: nextSnapshots });
  }

  public async saveOrder(orderedIds: ReadonlyArray<string>): Promise<void> {
    const snapshots = await this.readSnapshots();
    const position = new Map(orderedIds.map((id, index) => [id, index]));
    // Quem não está na lista (criado no meio tempo) vai para o fim, na ordem em que estava.
    const ordered = [...snapshots].sort((a, b) => (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity));
    await this.writeAtomically({ version: 1, workspaces: ordered });
  }

  private async readSnapshots(): Promise<ReadonlyArray<StoredWorkspaceSnapshot>> {
    try {
      return await this.file.read();
    } catch (error: unknown) {
      if (isFileNotFound(error)) {
        return [];
      }
      throw new Error(
        `Falha ao ler registry.json em "${this.filePath}": ${
          error instanceof Error ? error.message : 'formato inválido'
        }`
      );
    }
  }

  private rehydrateOrThrow(snapshot: StoredWorkspaceSnapshot): Workspace {
    const result = Workspace.rehydrate(snapshot);
    if (!result.ok) {
      throw result.error;
    }
    return result.value;
  }

  private writeAtomically(payload: WorkspaceRegistryFile): Promise<void> {
    return this.file.write(payload);
  }
}
