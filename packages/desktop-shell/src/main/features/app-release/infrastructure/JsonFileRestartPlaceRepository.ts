import fs from 'node:fs/promises';
import { z } from 'zod';
import { type RestartPlaceRepository, type SavedRestartPlace } from '@bento/core-domain';
import { writeJsonAtomically } from '../../../shared/jsonFile';

const id = z.string().min(1).max(128);
const fileSchema = z.object({
  version: z.literal(1),
  place: z.object({ workspaceId: id, projectId: id, tabId: id }).strict(),
  savedAt: z.number().int().nonnegative()
});

/**
 * `restart-place.json` (0600, pasta 0700): workspace, projeto e aba de antes do "Reiniciar agora".
 * Só ids. Lido uma vez e apagado; arquivo estragado = abre na tela de Workspaces, como sempre.
 */
export class JsonFileRestartPlaceRepository implements RestartPlaceRepository {
  public constructor(private readonly filePath: string) {}

  public async save(saved: SavedRestartPlace | null): Promise<void> {
    if (saved === null) {
      await fs.rm(this.filePath, { force: true });
      return;
    }
    await writeJsonAtomically(this.filePath, { version: 1, ...saved });
  }

  public async take(): Promise<SavedRestartPlace | null> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, 'utf-8');
    } catch {
      return null;
    }
    await fs.rm(this.filePath, { force: true });
    try {
      const { place, savedAt } = fileSchema.parse(JSON.parse(raw));
      return { place, savedAt };
    } catch {
      return null;
    }
  }
}
