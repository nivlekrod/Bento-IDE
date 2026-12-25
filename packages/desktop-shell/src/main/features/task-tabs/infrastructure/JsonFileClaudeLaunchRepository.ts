import { z } from 'zod';
import { readIfExists } from '../../../shared/heldFiles';
import { writeJsonAtomically } from '../../../shared/jsonFile';

/** Versão do Bento e catálogo de ferramentas do MCP com que o Claude da aba nasceu. */
export interface ClaudeLaunchStamp {
  readonly appVersion: string;
  /** Resumo (hash) dos nomes e parâmetros das ferramentas do bento-ide. */
  readonly tools: string;
}

const stampSchema = z.object({ appVersion: z.string().min(1).max(64), tools: z.string().min(1).max(64) }).strict();
const fileSchema = z.object({ version: z.literal(1), tabs: z.record(z.string().min(1).max(128), stampSchema) });

/**
 * `claude-launches.json` (0600, pasta 0700): para cada aba, com que Bento o Claude dela abriu (R75). O
 * Claude que sobrevive no tmux a uma atualização guarda a lista de ferramentas antiga; com a marca, a
 * barra oferece reabrir na mesma conversa. Só versão e hash, nada da conversa.
 */
export class JsonFileClaudeLaunchRepository {
  private cache: Record<string, ClaudeLaunchStamp> | null = null;
  private writes: Promise<void> = Promise.resolve();

  public constructor(private readonly file: string) {}

  public async read(tabId: string): Promise<ClaudeLaunchStamp | null> {
    return (await this.readAll())[tabId] ?? null;
  }

  public write(tabId: string, stamp: ClaudeLaunchStamp): Promise<void> {
    const next = this.writes.then(async () => {
      this.cache = { ...(await this.readAll()), [tabId]: stamp };
      await writeJsonAtomically(this.file, { version: 1, tabs: this.cache });
    });
    this.writes = next.catch(() => undefined);
    return next;
  }

  /** Aba fechada não volta: a marca dela sai. */
  public async forgetExcept(openTabIds: ReadonlySet<string>): Promise<void> {
    const current = await this.readAll();
    const kept = Object.fromEntries(Object.entries(current).filter(([tabId]) => openTabIds.has(tabId)));
    if (Object.keys(kept).length !== Object.keys(current).length) {
      this.cache = kept;
      await writeJsonAtomically(this.file, { version: 1, tabs: kept });
    }
  }

  /** Sem arquivo ou estragado = nenhuma marca (a aba vale como "aberta antes"). */
  private async readAll(): Promise<Record<string, ClaudeLaunchStamp>> {
    if (!this.cache) {
      const raw = await readIfExists(this.file);
      try {
        this.cache = fileSchema.parse(JSON.parse(raw ?? '')).tabs;
      } catch {
        this.cache = {};
      }
    }
    return this.cache;
  }
}
