import { z } from 'zod';
import { type SkillsPromptRepository } from '@bento/core-domain';
import { readIfExists } from '../../../shared/heldFiles';
import { writeJsonAtomically } from '../../../shared/jsonFile';

const fileSchema = z.object({
  version: z.literal(1).default(1),
  declinedProjects: z.array(z.string().min(1).max(128)).default([])
});

/**
 * `project-skills.json` (0600, pasta 0700): projetos em que a pessoa disse "Nunca neste projeto".
 * Só ids de projeto. Arquivo ausente ou estragado = ninguém recusou (a barra volta a perguntar).
 */
export class JsonFileSkillsPromptRepository implements SkillsPromptRepository {
  public constructor(private readonly filePath: string) {}

  public async isDeclined(projectId: string): Promise<boolean> {
    return (await this.read().catch((): ReadonlyArray<string> => [])).includes(projectId);
  }

  public async decline(projectId: string): Promise<void> {
    const declined = await this.read();
    if (!declined.includes(projectId)) {
      await writeJsonAtomically(this.filePath, { version: 1, declinedProjects: [...declined, projectId] });
    }
  }

  private async read(): Promise<ReadonlyArray<string>> {
    const raw = await readIfExists(this.filePath);
    try {
      return fileSchema.parse(JSON.parse(raw ?? '{}')).declinedProjects;
    } catch {
      return [];
    }
  }
}
