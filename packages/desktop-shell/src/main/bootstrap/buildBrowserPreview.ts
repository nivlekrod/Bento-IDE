import { type TaskTabRepository } from '@bento/core-domain';
import { BROWSER_ACTIVITY_IPC_CHANNELS } from '../../shared/contracts/browser-activity-ipc';
import { BROWSER_PREVIEW_IPC_CHANNELS } from '../../shared/contracts/browser-preview-ipc';
import {
  BrowserPreviewIpcController,
  BrowserPreviewRegistry,
  findLiveMcpPorts,
  reapOrphanBrowsers
} from '../features/browser-preview';
import { findSystemChromium, systemProcessTrees, systemRunningProcesses } from './systemBrowser';

/** Views do Theia por aba: a aba "Navegador" vive lá dentro. */
export interface BrowserPreviewViews {
  readonly sendToTab: (tabId: string, channel: string, payload: unknown) => void;
  readonly tabIdForWebContents: (webContentsId: number) => string | null;
  /** Janela principal: a bolinha do globo fica na barra do Bento, fora do Theia. */
  readonly sendToHost: (channel: string, payload: unknown) => void;
  /** Abre a aba Navegador no Theia da aba, sem roubar o foco (o Claude começou a usar o navegador). */
  readonly openBrowserTab: (tabId: string, auto: boolean) => Promise<void>;
}

export interface BrowserPreviewWiringDeps {
  readonly taskTabRepo: TaskTabRepository;
  readonly profileRoot: string;
  readonly views: BrowserPreviewViews;
  readonly isEnabled: () => Promise<boolean>;
  readonly storedPort: (tabId: string) => Promise<number | null>;
}

export interface BrowserPreviewWiring {
  readonly registry: BrowserPreviewRegistry;
  readonly ipc: BrowserPreviewIpcController;
}

/** Navegador headless por aba (Playwright do Claude age nele; a aba Navegador do Theia assiste ao vivo). */
export function buildBrowserPreview(deps: BrowserPreviewWiringDeps): BrowserPreviewWiring {
  const { views } = deps;
  // Sobras de um Bento que morreu à força: limpas antes do primeiro navegador desta sessão subir.
  const reaped = reapOrphanBrowsers(deps.profileRoot, systemProcessTrees).catch(() => 0);
  const registry = new BrowserPreviewRegistry({
    findBinary: async () => {
      await reaped;
      return findSystemChromium();
    },
    processes: systemProcessTrees,
    profileRoot: deps.profileRoot,
    isEnabled: deps.isEnabled,
    resolvePortOffset: async (tabId) => (await deps.taskTabRepo.findById(tabId))?.portOffset ?? null,
    storedPort: deps.storedPort,
    ...livePortsByTab(),
    onAgentConnect: (tabId) => void views.openBrowserTab(tabId, true),
    emitState: (state) => views.sendToTab(state.tabId, BROWSER_PREVIEW_IPC_CHANNELS.STATE_EVENT, state),
    emitFrame: (tabId, frame) => views.sendToTab(tabId, BROWSER_PREVIEW_IPC_CHANNELS.FRAME_EVENT, { tabId, ...frame }),
    emitActivity: (tabId, unseen) => views.sendToHost(BROWSER_ACTIVITY_IPC_CHANNELS.EVENT, { tabId, unseen })
  });
  const ipc = new BrowserPreviewIpcController(registry, (id) => views.tabIdForWebContents(id));
  return { registry, ipc };
}

/**
 * Portas que os MCPs `bento-browser` vivos chamam: as da aba e as das outras (que ela nunca toma).
 * Uma leitura dos processos vale por alguns segundos: a abertura do Bento reserva várias abas seguidas.
 */
function livePortsByTab() {
  let scan: { readonly at: number; readonly ports: Promise<Map<string, number[]>> } | null = null;
  const current = async (): Promise<Map<string, number[]>> => {
    if (!scan || Date.now() - scan.at > 5000) {
      scan = { at: Date.now(), ports: findLiveMcpPorts(systemRunningProcesses) };
    }
    return scan.ports;
  };
  const key = (tabId: string) => tabId.replace(/[^A-Za-z0-9_-]/g, '_');
  return {
    livePorts: async (tabId: string): Promise<ReadonlyArray<number>> => (await current()).get(key(tabId)) ?? [],
    livePortsOfOtherTabs: async (tabId: string): Promise<ReadonlyArray<number>> =>
      [...(await current())].flatMap(([tab, ports]) => (tab === key(tabId) ? [] : ports))
  };
}
