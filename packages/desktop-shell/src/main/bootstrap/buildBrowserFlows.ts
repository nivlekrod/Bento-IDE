import path from 'node:path';
import { BrowserToolTap, FlowRecorder, FlowRunner, FlowStore, PageProbe, SessionStore } from '../features/browser-flows';
import { findBackgroundBrowserMcpPorts, findLiveMcpPorts } from '../features/browser-preview';
import { probeLocalUrl, ToolUsageLog } from '../features/ide-mcp';
import { resolveNodeRuntime, toUnpackedPath } from '../shared/nodeRuntime';
import { systemRunningProcesses } from './systemBrowser';

interface TabBrowsers {
  ensure(tabId: string): Promise<string>;
  navigate(tabId: string, url: string): Promise<unknown>;
  stop(tabId: string): Promise<void>;
}

/** Porta do endpoint `http://127.0.0.1:<porta>` que o registro dá para a aba. */
function portOfEndpoint(endpoint: string): number {
  return Number(/:(\d+)\/?$/.exec(endpoint)?.[1] ?? 0);
}

/** Pacote resolvido a partir do `@playwright/mcp` (fora do `app.asar`). */
function fromBrowserMcp(specifier: string): string {
  return toUnpackedPath(require.resolve(specifier, { paths: [path.dirname(require.resolve('@playwright/mcp/package.json'))] }));
}

export interface BrowserFlowsDeps {
  /** Pasta do MCP (0700): script do executor e medição do bento-browser. */
  readonly directory: string;
  /** O navegador nasce depois do MCP (lê a porta que o MCP guardou): é procurado na hora da chamada. */
  readonly registry: () => TabBrowsers | null;
  readonly showBrowser: (tabId: string) => Promise<unknown>;
}

/**
 * Ferramentas do bento-ide que mexem no navegador da aba: abrir o app local e os fluxos (o hook mede e
 * captura cada passo; `save_flow`/`run_saved_flow` guardam e repetem; `save_session`/`use_session` trocam de perfil).
 */
export function buildBrowserFlows(deps: BrowserFlowsDeps) {
  const endpointFor = async (tabId: string): Promise<string> => {
    const registry = deps.registry();
    if (!registry) {
      throw new Error('O navegador da aba ainda não subiu.');
    }
    const endpoint = await registry.ensure(tabId);
    await deps.showBrowser(tabId);
    return endpoint;
  };
  const localApp = {
    open: async (tabId: string, url: string) => {
      const status = await probeLocalUrl(url);
      const registry = deps.registry();
      if (status !== null && registry) {
        await registry.navigate(tabId, url);
        await deps.showBrowser(tabId);
      }
      return { reachable: status !== null, status };
    }
  };
  const recorder = new FlowRecorder();
  const tap = new BrowserToolTap(recorder, new ToolUsageLog(path.join(deps.directory, 'browser-usage.json')));
  const runner = new FlowRunner({
    runtimeDirectory: deps.directory,
    // O mesmo Playwright que o MCP do navegador usa.
    playwrightCorePath: fromBrowserMcp('playwright-core'),
    playwrightTestPath: fromBrowserMcp('playwright/test'),
    node: resolveNodeRuntime()
  });
  const flows = new FlowStore({ recorder, runner, endpointFor });
  // Perfis de login: restaura a sessão e, se venceu, refaz o login pelo fluxo salvo (sem IA).
  const sessions = new SessionStore({ runner, flows, endpointFor });
  // Clique com diagnóstico e leitura da janela, num processo à parte (nunca no main).
  const probe = new PageProbe({ runtimeDirectory: deps.directory, playwrightCorePath: fromBrowserMcp('playwright-core'), node: resolveNodeRuntime() });
  const page = {
    click: async (tabId: string, request: Parameters<PageProbe['click']>[1]) => probe.click(await endpointFor(tabId), request),
    viewport: async (tabId: string) => probe.viewport(await endpointFor(tabId)),
    scroll: async (tabId: string, request: Parameters<PageProbe['scroll']>[1]) => probe.scroll(await endpointFor(tabId), request),
    here: async (tabId: string) => {
      const endpoint = await endpointFor(tabId);
      const [view, live, backgroundPorts] = await Promise.all([probe.viewport(endpoint), findLiveMcpPorts(systemRunningProcesses), findBackgroundBrowserMcpPorts(systemRunningProcesses)]);
      const mcpPorts = live.get(tabId.replace(/[^A-Za-z0-9_-]/g, '_')) ?? [];
      return { port: portOfEndpoint(endpoint), url: view.url, pages: view.pages, mcpPorts, backgroundPorts };
    },
    close: async (tabId: string) => {
      await deps.registry()?.stop(tabId);
    }
  };
  return { browserHooks: (tabId: string, body: unknown) => tap.handle(tabId, body), flows, sessions, localApp, page };
}
