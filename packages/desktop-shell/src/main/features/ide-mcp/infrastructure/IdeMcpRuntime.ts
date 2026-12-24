import { promises as fs } from 'node:fs';
import path from 'node:path';
import { launchInPlace, type OutlivingLaunch } from '../../../shared/nodeRuntime';
import { type BrowserMcpLaunch, resolveBrowserMcpLaunch } from './browserMcpLaunch';
import {
  type BrowserGateways,
  type FileOriginGateway,
  type IdeBridge,
  type OutsideFilesGateway,
  type RecordingsGateway,
  type ResourcesGateway,
  type TabScope
} from '../application/ToolTypes';
import { ensureRecordingsFolder } from '../../recordings';
import { BROWSER_HOOK_PATH, COMMAND_HOOK_PATH, IdeMcpHttpServer } from './IdeMcpHttpServer';
import { McpIdentity } from './McpIdentity';
import { ToolUsageLog } from './ToolUsageLog';

export interface IdeMcpRuntimeDeps extends BrowserGateways {
  /** Pasta (privada) onde ficam o segredo, a porta e os arquivos de config por aba. */
  readonly directory: string;
  readonly bridge: IdeBridge;
  readonly resolveTab: (tabId: string) => Promise<TabScope | null>;
  /** Origem (checkout e branch) de arquivo aberto fora da pasta da aba. */
  readonly fileOrigin: FileOriginGateway;
  readonly outsideFiles?: OutsideFilesGateway;
  readonly resources: ResourcesGateway;
  readonly recordings: RecordingsGateway;
  /** Corpo do hook do Bash de cada aba (espelho de comandos). */
  readonly commandHooks?: (tabId: string, body: unknown) => void;
  readonly browserHooks?: (tabId: string, body: unknown) => void;
  /** Como abrir o MCP do navegador para ele não fechar com o Bento; sem isso, de onde está. */
  readonly outlive?: OutlivingLaunch;
  /** Aviso para o Claude da aba aberto com o catálogo antigo de ferramentas (R75). */
  readonly launchNotice?: (tabId: string) => Promise<string | null>;
}

export const MCP_SERVER_NAME = 'bento-ide';
export const BROWSER_MCP_SERVER_NAME = 'bento-browser';
const BROWSER_CAPS = 'devtools,testing,storage';

/**
 * MCP oficial do Playwright (versão fixa no package.json) apontado para o navegador da aba
 * (flag --cdp-endpoint). Roda direto com Node: sem npx, é um processo por aba em vez de três, e
 * sem consulta à rede a cada Claude aberto. No executável, ver `resolveBrowserMcpLaunch`.
 */
export interface BrowserMcpOptions {
  /** Ações sem a página inteira na resposta e prints só em arquivo (menos tokens por passo). */
  readonly lean?: boolean;
}

/** Flags que cortam tokens: console só com erros; no modo econômico, sem snapshot nem imagem na resposta. */
export function browserEconomyFlags(options: BrowserMcpOptions): string[] {
  const lean = options.lean ? ['--snapshot-mode', 'none', '--image-responses', 'omit'] : [];
  return ['--console-level', 'error', ...lean];
}

export function browserMcpServer(cdpEndpoint: string, launch: BrowserMcpLaunch, recordingsDir: string | null = null, options: BrowserMcpOptions = {}) {
  // `devtools` liga a gravação de vídeo (browser_start_video e as marcações de ação); vídeo e print
  // sem nome vão para `<aba>/.bento/gravacoes`, que o git ignora.
  // `testing`: asserções (browser_verify_*) e localizador estável; `storage`: sessão e cookies (perfis de
  // login). `network` fica de fora: nada de resposta de API simulada, os testes usam o backend real.
  const recording = ['--caps', BROWSER_CAPS, ...(recordingsDir ? ['--output-dir', recordingsDir] : [])];
  const args = [...launch.args, ...recording, ...browserEconomyFlags(options), '--cdp-endpoint', cdpEndpoint];
  const server = { type: 'stdio', command: launch.command, args };
  return Object.keys(launch.env).length > 0 ? { ...server, env: launch.env } : server;
}

function playwrightMcpCli(): string {
  return path.join(path.dirname(require.resolve('@playwright/mcp/package.json')), 'cli.js');
}

/** Sobe o servidor MCP sob demanda e gera o arquivo `--mcp-config` de cada aba. */
export class IdeMcpRuntime {
  public readonly server: IdeMcpHttpServer;
  private readonly identity: McpIdentity;

  public constructor(private readonly deps: IdeMcpRuntimeDeps) {
    this.identity = new McpIdentity(path.join(deps.directory, 'secret'));
    this.server = new IdeMcpHttpServer({
      identity: this.identity,
      bridge: deps.bridge,
      resolveTab: deps.resolveTab,
      fileOrigin: deps.fileOrigin,
      resources: deps.resources,
      recordings: deps.recordings,
      portFile: path.join(deps.directory, 'port'),
      ...(deps.commandHooks ? { commandHooks: deps.commandHooks } : {}),
      ...(deps.outsideFiles ? { outsideFiles: deps.outsideFiles } : {}),
      ...(deps.localApp ? { localApp: deps.localApp } : {}),
      ...(deps.browserHooks ? { browserHooks: deps.browserHooks } : {}),
      ...(deps.flows ? { flows: deps.flows } : {}),
      ...(deps.sessions ? { sessions: deps.sessions } : {}),
      ...(deps.page ? { page: deps.page } : {}),
      ...(deps.tabs ? { tabs: deps.tabs } : {}),
      ...(deps.launchNotice ? { launchNotice: deps.launchNotice } : {}),
      usage: new ToolUsageLog(path.join(deps.directory, 'tool-usage.json'))
    });
  }

  /** Grava `<pasta>/<tabId>.json` (0600) e devolve o caminho; com endpoint, inclui o navegador da aba. */
  public async writeConfigForTab(tabId: string, cdpEndpoint: string | null = null, options: BrowserMcpOptions = {}): Promise<string> {
    await fs.mkdir(this.deps.directory, { recursive: true, mode: 0o700 });
    const file = this.configPath(tabId);
    const config = {
      mcpServers: {
        [MCP_SERVER_NAME]: {
          type: 'http',
          url: await this.server.url(),
          headers: { Authorization: `Bearer ${await this.identity.issueToken(tabId)}` }
        },
        ...(cdpEndpoint ? { [BROWSER_MCP_SERVER_NAME]: browserMcpServer(cdpEndpoint, await this.browserLaunch(), await this.recordingsDir(tabId), options) } : {})
      }
    };
    await fs.writeFile(file, JSON.stringify(config), { mode: 0o600 });
    return file;
  }

  /**
   * Endereço do hook do Bash e o arquivo (0600) com o cabeçalho do token da aba: o `curl` do hook lê
   * o token dali, fora da linha de comando e do ambiente.
   */
  public async writeHookAuth(tabId: string): Promise<{ readonly url: string; readonly browserUrl: string; readonly headerFile: string }> {
    await fs.mkdir(this.deps.directory, { recursive: true, mode: 0o700 });
    const headerFile = this.configPath(tabId).replace(/\.json$/, '.hook-auth');
    await fs.writeFile(headerFile, `Authorization: Bearer ${await this.identity.issueToken(tabId)}\n`, { mode: 0o600 });
    const base = await this.server.url();
    return { url: base.replace(/\/mcp$/, COMMAND_HOOK_PATH), browserUrl: base.replace(/\/mcp$/, BROWSER_HOOK_PATH), headerFile };
  }

  /**
   * Porta do navegador que o Claude da aba recebeu na última abertura. O Claude guarda o endpoint
   * enquanto vive (inclusive entre reinícios do Bento), então a aba precisa voltar nesta porta.
   */
  public async readBrowserPort(tabId: string): Promise<number | null> {
    try {
      const config = JSON.parse(await fs.readFile(this.configPath(tabId), 'utf8')) as unknown;
      return browserPortOf(config);
    } catch {
      return null;
    }
  }

  /** Comando do MCP do navegador; no AppImage grava antes o lançador estável que ele chama. */
  private async browserLaunch(): Promise<BrowserMcpLaunch> {
    const { file, ...node } = await (this.deps.outlive ?? launchInPlace())(playwrightMcpCli());
    const launch = resolveBrowserMcpLaunch({ env: process.env, cliPath: file, configDirectory: this.deps.directory, node });
    const [launcherPath] = launch.args;
    if (launch.launcher !== null && launcherPath) {
      await fs.writeFile(launcherPath, launch.launcher, { mode: 0o600 });
    }
    return launch;
  }

  /** Pasta das gravações da aba; sem aba conhecida (ou pasta sem permissão), o padrão do Playwright. */
  private async recordingsDir(tabId: string): Promise<string | null> {
    const scope = await this.deps.resolveTab(tabId);
    return scope ? ensureRecordingsFolder(scope.workspaceDirectory).catch(() => null) : null;
  }

  private configPath(tabId: string): string {
    return path.join(this.deps.directory, `${tabId.replace(/[^A-Za-z0-9_-]/g, '_')}.json`);
  }

  public stop(): Promise<void> {
    return this.server.stop();
  }
}

function browserPortOf(config: unknown): number | null {
  const servers = (config as { mcpServers?: Record<string, { args?: unknown }> } | null)?.mcpServers;
  const args = servers?.[BROWSER_MCP_SERVER_NAME]?.args;
  if (!Array.isArray(args)) {
    return null;
  }
  const endpoint = args[args.indexOf('--cdp-endpoint') + 1];
  const match = typeof endpoint === 'string' ? /^http:\/\/127\.0\.0\.1:(\d+)$/.exec(endpoint) : null;
  const port = match ? Number(match[1]) : NaN;
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
}
