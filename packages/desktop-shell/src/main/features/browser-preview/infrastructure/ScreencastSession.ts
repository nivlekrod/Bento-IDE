import { type PageTargetInfo, pickScreencastTarget } from '@bento/core-domain';
import { type CdpConnection, type CdpEvent } from './CdpConnection';

export interface ScreencastFrame {
  readonly data: string;
  readonly url: string | null;
}

export interface ScreencastSize {
  readonly width: number;
  readonly height: number;
}

const TARGET_EVENTS = new Set(['Target.targetCreated', 'Target.targetInfoChanged', 'Target.targetDestroyed']);
/** Transmissão que não começou (página carregando, navegador reiniciando) tenta de novo depois disto. */
export const SCREENCAST_RETRY_MS = 1000;

/**
 * Transmite a página mais nova do navegador. Só lê: nunca manda input, então não disputa com o
 * Playwright, que usa a própria conexão CDP.
 */
export class ScreencastSession {
  private readonly targets = new Map<string, PageTargetInfo>();
  private current: { readonly targetId: string; readonly sessionId: string } | null = null;
  private unsubscribe: (() => void) | null = null;
  private queue: Promise<void> = Promise.resolve();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  /** Quanto a janela passa da página, por janela: é fixo, então vale a primeira medida boa. */
  private readonly windowBars = new Map<number, readonly [number, number]>();

  public constructor(
    private readonly cdp: CdpConnection,
    private size: ScreencastSize,
    private readonly onFrame: (frame: ScreencastFrame) => void
  ) {}

  public async start(): Promise<void> {
    this.unsubscribe = this.cdp.onEvent((event) => this.handle(event));
    await this.cdp.send('Target.setDiscoverTargets', { discover: true });
    const { targetInfos } = (await this.cdp.send('Target.getTargets')) as { targetInfos: PageTargetInfo[] };
    targetInfos.forEach((target) => this.targets.set(target.targetId, target));
    this.follow();
    await this.queue;
  }

  /** A aba do Theia mudou de tamanho: a janela headless acompanha e a transmissão recomeça. */
  public async resize(size: ScreencastSize): Promise<void> {
    if (size.width === this.size.width && size.height === this.size.height) {
      return;
    }
    this.size = size;
    this.queue = this.queue
      .then(async () => {
        const current = this.current;
        if (current) {
          await this.cdp.send('Page.stopScreencast', {}, current.sessionId).catch(() => undefined);
          await this.startOn(current.targetId, current.sessionId).catch(() => this.failed());
        }
      })
      .catch(() => undefined);
    await this.queue;
  }

  /** O painel pediu a transmissão de novo: se nenhuma página está sendo transmitida, procura outra vez. */
  public refresh(): void {
    if (!this.current) {
      this.follow();
    }
  }

  public async stop(): Promise<void> {
    this.stopped = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.unsubscribe?.();
    this.unsubscribe = null;
    await this.queue;
    await this.detach();
  }

  private handle(event: CdpEvent): void {
    if (event.method === 'Page.screencastFrame') {
      void this.frame(event);
      return;
    }
    if (!TARGET_EVENTS.has(event.method)) {
      return;
    }
    const info = (event.params as { targetInfo?: PageTargetInfo }).targetInfo;
    if (event.method === 'Target.targetDestroyed') {
      this.targets.delete(String(event.params.targetId));
    } else if (info) {
      this.targets.set(info.targetId, info);
    }
    this.follow();
  }

  private async frame(event: CdpEvent): Promise<void> {
    const current = this.current;
    if (!current || event.sessionId !== current.sessionId) {
      return;
    }
    const params = event.params as { data: string; sessionId: number };
    await this.cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }, current.sessionId).catch(() => undefined);
    this.onFrame({ data: params.data, url: this.targets.get(current.targetId)?.url ?? null });
  }

  /** Serializa as trocas de página para não abrir duas transmissões ao mesmo tempo. */
  private follow(): void {
    this.queue = this.queue.then(() => this.followNow()).catch(() => undefined);
  }

  private async followNow(): Promise<void> {
    const next = pickScreencastTarget([...this.targets.values()]);
    if (next?.targetId === this.current?.targetId) {
      return;
    }
    await this.detach();
    if (!next) {
      return;
    }
    try {
      const { sessionId } = (await this.cdp.send('Target.attachToTarget', { targetId: next.targetId, flatten: true })) as {
        sessionId: string;
      };
      this.current = { targetId: next.targetId, sessionId };
      await this.startOn(next.targetId, sessionId);
    } catch {
      await this.failed();
    }
  }

  /**
   * Não deu para transmitir: solta a página e tenta de novo. Antes ela ficava marcada como
   * transmitida e o painel ficava sem imagem até a página mudar.
   */
  private async failed(): Promise<void> {
    await this.detach();
    if (this.stopped || this.retryTimer) {
      return;
    }
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.follow();
    }, SCREENCAST_RETRY_MS);
  }

  /** A janela headless fica do tamanho da aba: a página se ajusta (responsiva), não só a imagem. */
  private async startOn(targetId: string, sessionId: string): Promise<void> {
    const { width, height } = this.size;
    try {
      const { windowId } = (await this.cdp.send('Browser.getWindowForTarget', { targetId })) as { windowId: number };
      const [extraWidth, extraHeight] = await this.windowBar(windowId, sessionId);
      await this.cdp.send('Browser.setWindowBounds', {
        windowId,
        bounds: { width: width + extraWidth, height: height + extraHeight, windowState: 'normal' }
      });
    } catch {
      // Sem janela (ou o Playwright fixou o viewport): só a imagem se ajusta.
    }
    await this.cdp.send(
      'Page.startScreencast',
      { format: 'jpeg', quality: 70, maxWidth: width, maxHeight: height, everyNthFrame: 1 },
      sessionId
    );
  }

  /**
   * O headless desconta uma "barra" falsa da janela: somada, o viewport fica exato. Medir no meio de um
   * redimensionamento dá qualquer valor; negativo deixaria a janela inválida e a página sem imagem.
   */
  private async windowBar(windowId: number, sessionId: string): Promise<readonly [number, number]> {
    const known = this.windowBars.get(windowId);
    if (known) {
      return known;
    }
    const { result } = (await this.cdp.send(
      'Runtime.evaluate',
      { expression: '[outerWidth - innerWidth, outerHeight - innerHeight]', returnByValue: true },
      sessionId
    )) as { result: { value?: [number, number] } };
    const [width, height] = result.value ?? [0, 0];
    if (width < 0 || height < 0) {
      return [0, 0];
    }
    // Zero nos dois = viewport fixado pelo Playwright: não diz nada sobre a janela.
    if (width > 0 || height > 0) {
      this.windowBars.set(windowId, [width, height]);
    }
    return [width, height];
  }

  private async detach(): Promise<void> {
    const current = this.current;
    this.current = null;
    if (!current) {
      return;
    }
    await this.cdp.send('Page.stopScreencast', {}, current.sessionId).catch(() => undefined);
    await this.cdp.send('Target.detachFromTarget', { sessionId: current.sessionId }).catch(() => undefined);
  }
}
