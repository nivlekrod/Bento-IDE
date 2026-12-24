import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { type AddressInfo } from 'node:net';
import { handleRpcMessage } from '../application/McpProtocol';
import {
  type BrowserGateways,
  type FileOriginGateway,
  type IdeBridge,
  type OutsideFilesGateway,
  type RecordingsGateway,
  type ResourcesGateway,
  type TabScope,
  type ToolContext
} from '../application/ToolTypes';
import { type McpIdentity } from './McpIdentity';

const MAX_BODY_BYTES = 1_000_000;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

export interface IdeMcpServerDeps extends BrowserGateways {
  readonly identity: McpIdentity;
  readonly bridge: IdeBridge;
  readonly resolveTab: (tabId: string) => Promise<TabScope | null>;
  readonly fileOrigin: FileOriginGateway;
  readonly outsideFiles?: OutsideFilesGateway;
  readonly resources: ResourcesGateway;
  readonly recordings: RecordingsGateway;
  /** Arquivo onde a porta é lembrada para continuar a mesma entre execuções. */
  readonly portFile: string;
  /** Corpo do hook do Bash da aba (espelho de comandos); a resposta é sempre vazia. */
  readonly commandHooks?: (tabId: string, body: unknown) => void;
  /** Depois de cada ferramenta do bento-browser: mede a resposta e guarda o código do passo. */
  readonly browserHooks?: (tabId: string, body: unknown) => void;
  readonly usage?: { record(tabId: string, name: string): void };
  /** Aviso para o Claude da aba aberto com o catálogo antigo de ferramentas; null = nada a dizer. */
  readonly launchNotice?: (tabId: string) => Promise<string | null>;
}

export const COMMAND_HOOK_PATH = '/hooks/bash';
export const BROWSER_HOOK_PATH = '/hooks/browser';
const ROUTES = new Set(['/mcp', COMMAND_HOOK_PATH, BROWSER_HOOK_PATH]);

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Corpo grande demais.'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    request.on('error', reject);
  });
}

function send(response: ServerResponse, status: number, body?: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(body === undefined ? undefined : JSON.stringify(body));
}

/** Servidor MCP (HTTP, JSON-RPC) só em 127.0.0.1, com token por aba. Nada é registrado em log. */
export class IdeMcpHttpServer {
  private server: http.Server | null = null;
  private starting: Promise<number> | null = null;

  public constructor(private readonly deps: IdeMcpServerDeps) {}

  public async url(): Promise<string> {
    return `http://127.0.0.1:${await this.ensureStarted()}/mcp`;
  }

  public ensureStarted(): Promise<number> {
    this.starting ??= this.listen();
    return this.starting;
  }

  public async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.starting = null;
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  }

  private async listen(): Promise<number> {
    const preferred = this.readPreferredPort();
    const port = await this.tryListen(preferred).catch(() => this.tryListen(0));
    fs.writeFileSync(this.deps.portFile, String(port), { mode: 0o600 });
    return port;
  }

  private readPreferredPort(): number {
    try {
      const value = Number.parseInt(fs.readFileSync(this.deps.portFile, 'utf-8'), 10);
      return Number.isInteger(value) && value > 1024 && value < 65536 ? value : 0;
    } catch {
      return 0;
    }
  }

  private tryListen(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((request, response) => {
        void this.handle(request, response).catch(() => send(response, 500));
      });
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        this.server = server;
        resolve((server.address() as AddressInfo).port);
      });
    });
  }

  private isAllowedRequest(request: IncomingMessage): boolean {
    const host = (request.headers.host ?? '').split(':')[0] ?? '';
    // Sem Origin: só clientes que não são páginas web; Host local evita DNS rebinding.
    return LOCAL_HOSTS.has(host) && request.headers.origin === undefined;
  }

  private async authenticate(
    request: IncomingMessage
  ): Promise<(TabScope & { tabId: string }) | null> {
    const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
    const tabId = bearer ? await this.deps.identity.verify(bearer) : null;
    const tab = tabId ? await this.deps.resolveTab(tabId) : null;
    return tabId && tab ? { tabId, workspaceDirectory: tab.workspaceDirectory, projectDirectory: tab.projectDirectory } : null;
  }

  private async parseBody(request: IncomingMessage): Promise<unknown> {
    try {
      return JSON.parse(await readBody(request));
    } catch {
      return undefined;
    }
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!this.isAllowedRequest(request) || !ROUTES.has(request.url ?? '')) {
      return send(response, 403);
    }
    const session = await this.authenticate(request);
    if (!session) {
      return send(response, 401);
    }
    if (request.method !== 'POST') {
      return send(response, 405);
    }
    const message = await this.parseBody(request);
    if (request.url !== '/mcp') {
      // Nunca devolve corpo: o hook não pode mudar nem bloquear o comando ou a ferramenta.
      this.hookFor(request.url)?.(session.tabId, message);
      return send(response, 204);
    }
    if (message === undefined) {
      return send(response, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido.' } });
    }
    const reply = await handleRpcMessage(message, this.toolContext(session));
    return reply ? send(response, 200, reply) : send(response, 202);
  }

  private hookFor(url: string | undefined): ((tabId: string, body: unknown) => void) | undefined {
    return url === COMMAND_HOOK_PATH ? this.deps.commandHooks : this.deps.browserHooks;
  }

  private toolContext(session: TabScope & { tabId: string }): ToolContext {
    const { bridge, fileOrigin, resources, recordings, localApp, usage, flows, sessions, page, outsideFiles, tabs } = this.deps;
    const optional = { ...(outsideFiles ? { outsideFiles } : {}), ...(localApp ? { localApp } : {}), ...(usage ? { usage } : {}), ...(flows ? { flows } : {}), ...(sessions ? { sessions } : {}), ...(page ? { page } : {}), ...(tabs ? { tabs } : {}) };
    const notice = this.deps.launchNotice;
    return { ...session, bridge, fileOrigin, resources, recordings, ...optional, ...(notice ? { launchNotice: () => notice(session.tabId) } : {}) };
  }
}
