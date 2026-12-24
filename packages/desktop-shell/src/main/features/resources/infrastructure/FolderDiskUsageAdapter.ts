import { type DiskUsageGateway, type DiskUsageRequest } from '@bento/core-domain';
import { type FolderMeasure } from '../../../shared/folderMeasure';

const CACHE_MS = 5 * 60_000;

interface CacheEntry {
  readonly bytes: number | null;
  readonly measuredAt: number;
}

/**
 * Disco de cada pasta, sem seguir links (node_modules e .venv compartilhados não contam)
 * e sem sair do sistema de arquivos. Só mede quando pedido (tela aberta), uma pasta por vez, e
 * guarda o resultado por 5 minutos; enquanto mede, devolve o valor antigo ou null.
 */
export class FolderDiskUsageAdapter implements DiskUsageGateway {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly queue = new Map<string, DiskUsageRequest>();
  private running = false;

  public constructor(
    private readonly measure: FolderMeasure,
    private readonly now: () => number = Date.now
  ) {}

  public async sizesOf(requests: ReadonlyArray<DiskUsageRequest>): Promise<ReadonlyMap<string, number | null>> {
    const result = new Map<string, number | null>();
    for (const request of requests) {
      const key = this.keyOf(request);
      const cached = this.cache.get(key);
      result.set(request.directory, cached?.bytes ?? null);
      if (!cached || this.now() - cached.measuredAt > CACHE_MS) {
        this.queue.set(key, request);
      }
    }
    void this.drain();
    return result;
  }

  /** Espera a fila esvaziar (testes). */
  public async idle(): Promise<void> {
    while (this.running || this.queue.size > 0) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  private keyOf(request: DiskUsageRequest): string {
    return JSON.stringify([request.directory, [...request.exclude].sort()]);
  }

  private async drain(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      for (let next = this.queue.entries().next(); !next.done; next = this.queue.entries().next()) {
        const [key, request] = next.value;
        this.queue.delete(key);
        this.cache.set(key, { bytes: await this.measure(request.directory, request.exclude), measuredAt: this.now() });
      }
    } finally {
      this.running = false;
    }
  }
}
