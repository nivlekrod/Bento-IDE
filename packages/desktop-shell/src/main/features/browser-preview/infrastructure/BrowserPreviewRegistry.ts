import { type BrowserPreviewStateDto, normalizeBrowserUrl, stoppedState } from '@bento/core-domain';
import { BrowserActivityObserver } from './BrowserActivityObserver';
import { type BrowserTabEntry as Entry, BrowserTabEntries, type BrowserTabEntriesDeps } from './BrowserTabEntries';
import { CdpConnection } from './CdpConnection';
import { navigateNewestPage } from './navigateNewestPage';
import { DEFAULT_IDLE_MS, LazyCdpProxy } from './LazyCdpProxy';
import { listenOnAllowedPort } from './reserveTabPort';
import { type ScreencastFrame, ScreencastSession, type ScreencastSize } from './ScreencastSession';

/** Processo, porta e portas vivas vêm de `BrowserTabEntriesDeps`. */
export interface BrowserPreviewRegistryDeps extends BrowserTabEntriesDeps {
  readonly emitState: (state: BrowserPreviewStateDto) => void;
  readonly emitFrame: (tabId: string, frame: ScreencastFrame) => void;
  /** Bolinha do globo: `unseen` = o Claude abriu/navegou página sem a aba Navegador transmitindo. */
  readonly emitActivity?: (tabId: string, unseen: boolean) => void;
  /** Tela "Ferramentas": com o navegador desligado ele não sobe (nem pelo ▶ da aba Navegador). */
  readonly isEnabled?: () => Promise<boolean>;
  /** O Claude conectou ou mandou um comando ao navegador da aba (o proxy só é usado pelo MCP): a aba Navegador abre sozinha, mesmo depois de fechada. */
  readonly onAgentConnect?: (tabId: string) => void;
  /** Ociosidade do navegador sob demanda (padrão: 15 min sem tráfego, checado a cada 1 min). */
  readonly idle?: { readonly idleMs: number; readonly checkEveryMs: number };
}

/** Um Chromium headless por aba: sobe, para, e transmite a página só enquanto o painel estiver aberto. */
export class BrowserPreviewRegistry {
  private readonly entries: BrowserTabEntries;

  public constructor(private readonly deps: BrowserPreviewRegistryDeps) {
    this.entries = new BrowserTabEntries(deps);
  }

  public state(tabId: string): BrowserPreviewStateDto {
    return this.entries.get(tabId)?.state ?? stoppedState(tabId);
  }

  /**
   * Endpoint fixo da aba para o `--cdp-endpoint` do MCP, sem subir o Chromium: ele sobe na primeira
   * conexão e para depois de um tempo sem tráfego e sem a aba Navegador assistindo.
   */
  public async reserve(tabId: string): Promise<string> {
    await this.assertEnabled();
    const entry = await this.entries.getOrCreate(tabId);
    if (!entry.proxy || entry.opening.running) {
      await entry.opening.run(() => this.openPort(tabId, entry));
    }
    return `http://127.0.0.1:${entry.port}`;
  }

  private async openPort(tabId: string, entry: Entry): Promise<void> {
    const others = async () => [...this.entries.takenPorts(), ...((await this.deps.livePortsOfOtherTabs?.(tabId).catch(() => [])) ?? [])];
    await listenOnAllowedPort(entry, (port) => this.proxyFor(tabId, port), others).catch((error: unknown) => {
      this.update(tabId, { status: 'error', error: error instanceof Error ? error.message : 'Porta indisponível.' });
      throw error;
    });
    await this.openAliases(tabId, entry);
  }

  /**
   * Claude vivo que ainda chama uma porta antiga da aba (aberto antes de a porta mudar) ganha essa
   * porta de volta, ligada ao mesmo navegador. Porta de outra aba ou ocupada fica de fora.
   */
  private async openAliases(tabId: string, entry: Entry): Promise<void> {
    const [live, others]: ReadonlyArray<number>[] = await Promise.all([
      this.deps.livePorts?.(tabId).catch(() => []) ?? [],
      this.deps.livePortsOfOtherTabs?.(tabId).catch(() => []) ?? []
    ]);
    for (const port of (live ?? []).filter((item) => !this.entries.takenPorts().includes(item) && !others?.includes(item))) {
      const alias = this.proxyFor(tabId, port);
      entry.aliases.push(alias);
      await alias.listen().catch(() => entry.aliases.splice(entry.aliases.indexOf(alias), 1));
    }
  }

  private proxyFor(tabId: string, port: number): LazyCdpProxy {
    return new LazyCdpProxy({
      port,
      ensureTarget: async () => {
        this.deps.onAgentConnect?.(tabId);
        return Number(new URL(await this.ensure(tabId)).port);
      },
      onClientActivity: () => this.deps.onAgentConnect?.(tabId),
      onIdle: () => void this.stopIfIdle(tabId),
      ...this.deps.idle
    });
  }

  /**
   * Abertura do Bento: reabre a porta das abas cujo Claude sobreviveu (sessão tmux), uma por vez e
   * na porta que cada Claude já conhece. Sem isso o MCP desse Claude bate numa porta fechada.
   */
  public async restore(tabIds: ReadonlyArray<string>): Promise<void> {
    for (const tabId of tabIds) {
      await this.reserve(tabId).catch(() => undefined);
    }
  }

  /** Garante o navegador da aba e devolve o endpoint HTTP interno dele. */
  public async ensure(tabId: string): Promise<string> {
    await this.assertEnabled();
    const entry = await this.entries.getOrCreate(tabId);
    // O perfil é um só por aba: abrir no meio da parada daria a pasta a quem ainda a apaga.
    await entry.stopping.running;
    if (entry.endpoint && entry.process.isRunning()) {
      return entry.endpoint.httpUrl;
    }
    return entry.starting.run(() => this.start(tabId, entry));
  }

  private async start(tabId: string, entry: Entry): Promise<string> {
    this.update(tabId, { status: 'starting', error: null });
    try {
      entry.endpoint = await entry.process.start(() => this.handleExit(tabId));
      this.update(tabId, { status: 'running' });
      await this.observe(tabId, entry, entry.endpoint.wsUrl);
      return entry.endpoint.httpUrl;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Falha ao iniciar o navegador.';
      this.update(tabId, { status: 'error', error: message });
      throw error;
    }
  }

  public async stop(tabId: string): Promise<void> {
    const entry = this.entries.get(tabId);
    await entry?.stopping.run(() => this.halt(tabId, entry));
  }

  private async halt(tabId: string, entry: Entry): Promise<void> {
    await this.unwatch(tabId);
    this.closeObserver(entry);
    await entry.process.stop();
    entry.endpoint = null;
    this.update(tabId, { status: 'stopped', url: null, error: null });
  }

  /** Barra de endereço do painel: abre a URL na página mais nova (a mesma que o painel mostra). */
  public async navigate(tabId: string, input: string): Promise<void> {
    const url = normalizeBrowserUrl(input);
    if (!url) {
      throw new Error('Endereço inválido.');
    }
    await this.ensure(tabId);
    const wsUrl = this.entries.get(tabId)?.endpoint?.wsUrl;
    if (!wsUrl) {
      throw new Error('Navegador da aba não está rodando.');
    }
    await navigateNewestPage(wsUrl, url);
  }

  /** Transmite a página no tamanho pedido; se já transmite, só acompanha o novo tamanho. */
  public async watch(tabId: string, size: ScreencastSize): Promise<void> {
    const entry = this.entries.get(tabId);
    if (!entry?.endpoint) {
      return;
    }
    if (entry.watch) {
      await entry.watch.session.resize(size);
      entry.watch.session.refresh();
      return;
    }
    const cdp = await CdpConnection.open(entry.endpoint.wsUrl);
    const raced = this.entries.get(tabId)?.watch;
    if (raced) {
      // Outra chamada abriu a transmissão enquanto esta conectava.
      cdp.close();
      await raced.session.resize(size);
      return;
    }
    const session = new ScreencastSession(cdp, size, (frame) => this.forward(tabId, frame));
    entry.watch = { cdp, session };
    this.deps.emitActivity?.(tabId, false);
    await session.start();
  }

  public async unwatch(tabId: string): Promise<void> {
    const entry = this.entries.get(tabId);
    const watch = entry?.watch;
    if (!entry || !watch) {
      return;
    }
    entry.watch = null;
    await watch.session.stop().catch(() => undefined);
    watch.cdp.close();
  }

  public async remove(tabId: string): Promise<void> {
    await this.stop(tabId);
    const entry = this.entries.get(tabId);
    [entry?.proxy, ...(entry?.aliases ?? [])].forEach((proxy) => proxy?.close());
    this.entries.delete(tabId);
  }

  public async stopAll(): Promise<void> {
    await Promise.all([...this.entries.keys()].map((tabId) => this.remove(tabId)));
  }

  /** Fechamento do app: mata todos os navegadores na hora, sem esperar. */
  public killAllNow(): void {
    this.entries.forEach((entry) => {
      entry.watch?.cdp.close();
      entry.observer?.close();
      [entry.proxy, ...entry.aliases].forEach((proxy) => proxy?.close());
      entry.process.killNow();
    });
    this.entries.clear();
  }

  private async assertEnabled(): Promise<void> {
    if (this.deps.isEnabled && !(await this.deps.isEnabled())) {
      throw new Error('Navegador da aba desligado em Configurações > Ferramentas.');
    }
  }

  /**
   * Ninguém assistindo nem usando nenhuma porta da aba: para; o MCP reconecta pelo proxy (e o
   * Chromium sobe de novo) na próxima chamada.
   */
  private async stopIfIdle(tabId: string): Promise<void> {
    const entry = this.entries.get(tabId);
    // Abrindo ainda não passa tráfego: parar aqui derrubaria quem o pediu.
    if (!entry || entry.starting.running || entry.watch || !entry.process.isRunning()) {
      return;
    }
    const idleMs = this.deps.idle?.idleMs ?? DEFAULT_IDLE_MS;
    const busy = [entry.proxy, ...entry.aliases].some((proxy) => proxy && proxy.idleForMs < idleMs);
    if (!busy) {
      await this.stop(tabId);
    }
  }

  /** Sem o observador o navegador funciona igual, só sem a bolinha. */
  private async observe(tabId: string, entry: Entry, wsUrl: string): Promise<void> {
    this.closeObserver(entry);
    entry.observer = await BrowserActivityObserver.open(wsUrl, () => {
      if (!this.entries.get(tabId)?.watch) {
        this.deps.emitActivity?.(tabId, true);
      }
    }).catch(() => null);
  }

  private closeObserver(entry: Entry): void {
    entry.observer?.close();
    entry.observer = null;
  }

  private forward(tabId: string, frame: ScreencastFrame): void {
    if (frame.url !== this.state(tabId).url) {
      this.update(tabId, { url: frame.url });
    }
    this.deps.emitFrame(tabId, frame);
  }

  private handleExit(tabId: string): void {
    const entry = this.entries.get(tabId);
    if (entry) {
      entry.endpoint = null;
      this.closeObserver(entry);
      void this.unwatch(tabId);
    }
    this.update(tabId, { status: 'stopped', url: null });
  }

  private update(tabId: string, patch: Partial<Omit<BrowserPreviewStateDto, 'tabId'>>): void {
    const entry = this.entries.get(tabId);
    const next = { ...this.state(tabId), ...patch };
    if (entry) {
      entry.state = next;
    }
    this.deps.emitState(next);
  }
}
