/** O pedaço do `autoUpdater` (electron-updater) que o Bento usa. */
export interface ReleaseUpdater {
  isUpdaterActive(): boolean;
  checkForUpdates(): Promise<unknown>;
  install(isSilent: boolean, isForceRunAfter: boolean): boolean;
}

export interface GithubReleaseUpdateDeps {
  readonly updater: ReleaseUpdater;
  /** Liga o aviso de "versão baixada" do updater. */
  readonly onDownloaded: (listener: (version: string, file: string) => void) => void;
  /** Avisa a janela (chip "Bento atualizado · Reiniciar" da barra) que a versão nova está pronta. */
  readonly announce: (version: string) => void;
  readonly logError: (message: string) => void;
  /** O instalador do Windows reabre o app ao terminar; no Linux, quem reabre é o próprio Bento. */
  readonly installerReopens?: boolean;
  /** Só no Windows: confere que o instalador baixado abre; rejeita com o motivo. */
  readonly installerOpens?: ((file: string) => Promise<void>) | undefined;
  /** Release rápida ligada em Ferramentas (lida a cada volta, sem reiniciar). */
  readonly hotRelease?: () => Promise<boolean>;
  /** De quanto em quanto tempo olha se é hora de procurar. */
  readonly intervalMs?: number;
  readonly now?: () => number;
}

const SIX_HOURS = 6 * 60 * 60 * 1000;
/** Release rápida: a volta do relógio, e cada volta procura. */
const HOT_MS = 3 * 60 * 1000;

/**
 * Atualização pelas Releases do GitHub: procura ao abrir e a cada 6 h (3 min com a release rápida), baixa em segundo plano e
 * instala ao fechar o Bento (ou na hora, pelo "Reiniciar agora" da barra). Só age no app empacotado.
 */
export class GithubReleaseUpdateAdapter {
  private downloaded: string | null = null;
  private file = '';
  /** Versão cujo instalador não abriu (antivírus). */
  private refused: string | null = null;
  private lastCheck = 0;
  private timer: NodeJS.Timeout | null = null;

  public constructor(private readonly deps: GithubReleaseUpdateDeps) {}

  public start(): void {
    if (!this.deps.updater.isUpdaterActive()) {
      return;
    }
    this.deps.onDownloaded((version, file) => {
      this.file = file;
      if (!this.deps.installerOpens) {
        this.offer(version);
      } else if (version !== this.refused) {
        // Recusada, só a próxima abertura do Bento tenta de novo: insistir não muda a resposta do antivírus.
        this.deps.installerOpens(file).then(
          () => this.offer(version),
          (error: unknown) => this.refuse(version, error)
        );
      }
    });
    this.check();
    this.timer = setInterval(() => void this.tick(), this.deps.intervalMs ?? HOT_MS);
    this.timer.unref();
  }

  /** Versão já baixada que entra ao reiniciar; null = nada pendente. */
  public pendingVersion(): string | null {
    return this.downloaded;
  }

  /** O instalador da versão baixada não abriu: quem a instala é a pessoa. */
  public needsHand(): boolean {
    return this.refused !== null && this.refused === this.downloaded;
  }

  /** De novo antes de reiniciar: o antivírus pode ter mudado de ideia desde o download. */
  public async ensureInstallable(): Promise<void> {
    try {
      await this.deps.installerOpens?.(this.file);
    } catch (error: unknown) {
      if (this.downloaded) {
        this.refuse(this.downloaded, error);
      }
      throw error;
    }
  }

  /**
   * Chamar antes de sair: o electron-updater não instala sozinho (`autoInstallOnAppQuit` desligado). Síncrona
   * no Linux; no Windows o instalador segue sozinho. Devolve se é ele quem vai reabrir o app.
   */
  public installPending({ reopen }: { readonly reopen: boolean } = { reopen: false }): boolean {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.downloaded === null || this.needsHand()) {
      return false;
    }
    this.downloaded = null;
    const reopens = reopen && this.deps.installerReopens === true;
    return this.deps.updater.install(true, reopens) && reopens;
  }

  private offer(version: string): void {
    this.downloaded = version;
    this.deps.announce(version);
  }

  private refuse(version: string, error: unknown): void {
    this.refused = version;
    this.logFailure(error);
    this.offer(version);
  }

  /** Com a release rápida, procura a cada volta; sem ela, só depois de 6 h da última vez. */
  private async tick(): Promise<void> {
    const hot = await (this.deps.hotRelease?.() ?? Promise.resolve(false)).catch(() => false);
    if (hot || this.time() - this.lastCheck >= SIX_HOURS) {
      this.check();
    }
  }

  private time(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private check(): void {
    this.lastCheck = this.time();
    this.deps.updater.checkForUpdates().catch((error: unknown) => this.logFailure(error));
  }

  private logFailure(error: unknown): void {
    this.deps.logError(error instanceof Error ? error.message : String(error));
  }
}
