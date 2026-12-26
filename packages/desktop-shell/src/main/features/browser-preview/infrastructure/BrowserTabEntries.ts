import path from 'node:path';
import { type BrowserPreviewStateDto, chooseTabDebugPort, debugPortForTab, stoppedState } from '@bento/core-domain';
import { type ProcessTrees } from '../../../shared/processTrees';
import { type BrowserActivityObserver } from './BrowserActivityObserver';
import { type CdpConnection } from './CdpConnection';
import { type BrowserEndpoint, HeadlessBrowserProcess } from './HeadlessBrowserProcess';
import { type LazyCdpProxy } from './LazyCdpProxy';
import { type ScreencastSession } from './ScreencastSession';
import { SharedStep } from './SharedStep';

export interface BrowserTabEntry {
  readonly process: HeadlessBrowserProcess;
  /** Porta fixa da aba (só muda ao abrir, se o sistema a negar); o Chromium escuta numa interna e o proxy liga as duas. */
  port: number;
  proxy: LazyCdpProxy | null;
  readonly opening: SharedStep<void>;
  /** Portas antigas que um Claude vivo ainda chama (de antes de a porta da aba mudar): mesmo navegador. */
  readonly aliases: LazyCdpProxy[];
  /** Chamadas simultâneas (proxy, ▶) sobem um Chromium só. */
  readonly starting: SharedStep<string>;
  readonly stopping: SharedStep<void>;
  endpoint: BrowserEndpoint | null;
  state: BrowserPreviewStateDto;
  watch: { readonly cdp: CdpConnection; readonly session: ScreencastSession } | null;
  observer: BrowserActivityObserver | null;
}

export interface BrowserTabEntriesDeps {
  readonly findBinary: () => Promise<string | null>;
  readonly processes: ProcessTrees;
  /** Pasta privada onde ficam os perfis temporários (um por aba). */
  readonly profileRoot: string;
  readonly resolvePortOffset: (tabId: string) => Promise<number | null>;
  /** Porta que o Claude vivo da aba já conhece; vale mais que a calculada pelo `portOffset`. */
  readonly storedPort?: (tabId: string) => Promise<number | null>;
  /** Portas que o MCP vivo do Claude desta aba chama agora; valem mais que a gravada. */
  readonly livePorts?: (tabId: string) => Promise<ReadonlyArray<number>>;
  /** Portas que os Claudes vivos das outras abas chamam: nunca são dadas a esta. */
  readonly livePortsOfOtherTabs?: (tabId: string) => Promise<ReadonlyArray<number>>;
}

/**
 * Navegador de cada aba (processo, porta, proxy, transmissão). A porta é escolhida uma vez por
 * aba (`chooseTabDebugPort`): a que o Claude vivo dela chama, a gravada, senão `39300 + portOffset`,
 * sem nunca tomar a de outra aba (carregada aqui ou chamada por um Claude vivo).
 */
export class BrowserTabEntries extends Map<string, BrowserTabEntry> {
  /** Criação em andamento por aba: duas chamadas juntas não abrem dois proxies. */
  private readonly creating = new Map<string, Promise<BrowserTabEntry>>();

  public constructor(private readonly deps: BrowserTabEntriesDeps) {
    super();
  }

  public async getOrCreate(tabId: string): Promise<BrowserTabEntry> {
    const existing = this.get(tabId);
    if (existing) {
      return existing;
    }
    let pending = this.creating.get(tabId);
    if (!pending) {
      pending = this.create(tabId).finally(() => this.creating.delete(tabId));
      this.creating.set(tabId, pending);
    }
    return pending;
  }

  private async create(tabId: string): Promise<BrowserTabEntry> {
    const [binary, portOffset, stored, live, othersLive] = await Promise.all([
      this.deps.findBinary(),
      this.deps.resolvePortOffset(tabId),
      this.deps.storedPort?.(tabId).catch(() => null) ?? null,
      this.deps.livePorts?.(tabId).catch(() => []) ?? [],
      this.deps.livePortsOfOtherTabs?.(tabId).catch(() => []) ?? []
    ]);
    if (!binary) {
      throw new Error('Chromium não encontrado. Rode `npx playwright install chromium` ou defina BENTO_BROWSER_PATH.');
    }
    if (portOffset === null) {
      throw new Error('Aba não encontrada.');
    }
    const profileDir = path.join(this.deps.profileRoot, tabId.replace(/[^A-Za-z0-9_-]/g, '_'));
    const process = new HeadlessBrowserProcess({ binary, port: 0, profileDir, processes: this.deps.processes });
    const claims = { live, stored, base: debugPortForTab(portOffset) };
    const port = chooseTabDebugPort(claims, [...this.takenPorts(), ...othersLive]);
    const entry: BrowserTabEntry = {
      process,
      port,
      proxy: null,
      opening: new SharedStep(),
      aliases: [],
      starting: new SharedStep(),
      stopping: new SharedStep(),
      endpoint: null,
      state: stoppedState(tabId),
      watch: null,
      observer: null
    };
    this.set(tabId, entry);
    return entry;
  }

  /** Portas já usadas por alguma aba (principal e apelidos). */
  public takenPorts(): number[] {
    return [...this.values()].flatMap((item) => [item.port, ...item.aliases.map((alias) => alias.port)]);
  }
}
