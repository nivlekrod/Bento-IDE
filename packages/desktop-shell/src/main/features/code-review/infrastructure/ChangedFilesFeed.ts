import { sameDirectory } from '@bento/core-domain';
import { type ChangedFileDto } from '../../../../shared/contracts/changed-files-ipc';
import { type SessionScope } from './SessionChangedFiles';

export const CHANGED_FILES_INTERVAL_MS = 2000;

export interface ChangedFilesTarget extends SessionScope {
  readonly tabId: string;
}

export interface ChangedFilesFeedDeps {
  /** Aba à vista (só ela é lida); null sem aba ativa. */
  readonly activeTarget: () => Promise<ChangedFilesTarget | null>;
  readonly scan: (scope: SessionScope) => Promise<ChangedFileDto[]>;
  readonly publish: (tabId: string, files: ReadonlyArray<ChangedFileDto>) => void;
}

/**
 * Manda para o Code da aba ativa a lista de arquivos alterados, a cada 2 s. Manda mesmo sem
 * mudança: uma view recarregada recebe a lista no próximo ciclo. Um ciclo não começa antes do
 * anterior terminar.
 */
export class ChangedFilesFeed {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private readonly lastSent = new Map<string, ReadonlyArray<ChangedFileDto>>();

  public constructor(private readonly deps: ChangedFilesFeedDeps) {}

  public start(intervalMs: number = CHANGED_FILES_INTERVAL_MS): void {
    this.stop();
    this.timer = setInterval(() => void this.tick(), intervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Arquivo da última lista mandada para a aba; fora dela, null (a view só lê o que a lista mostrou). */
  public sentFile(tabId: string, path: string): ChangedFileDto | null {
    return this.lastSent.get(tabId)?.find((file) => sameDirectory(file.path, path)) ?? null;
  }

  public async tick(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      const target = await this.deps.activeTarget();
      if (target) {
        const files = await this.deps.scan(target);
        this.lastSent.set(target.tabId, files);
        this.deps.publish(target.tabId, files);
      }
    } catch {
      // Falha de leitura (git, disco) só pula este ciclo.
    } finally {
      this.running = false;
    }
  }
}
