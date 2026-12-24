import { type BoardDigest, type BoardEraseRequest, type CreatedWorktrees, type FlowDiagram, type OpenTabFolderChoice, type OpenTabsDto, type ProjectResourcesDto, type ReminderPatch, type WorkspaceReminder, type WorktreeWish } from '@bento/core-domain';
import { type IdeBridgeMethod } from './IdeBridgeMethods';
import { type PageGateway, type VideoFacts } from './PageTypes';

export type { PageGateway } from './PageTypes';

export interface IdeBridge {
  call(tabId: string, method: IdeBridgeMethod, params: unknown): Promise<unknown>;
}

/** De onde vem um arquivo fora da pasta da aba (ex.: "worktrees/FL-1 · branch fix/x"). */
export interface FileOriginGateway {
  describe(absolutePath: string, projectDirectory: string): Promise<string>;
}

/** Arquivos fora da pasta da aba, só para ver. */
export interface OutsideFilesGateway {
  /** Pastas do `git worktree list` do projeto (as worktrees do Bento ficam fora da pasta vinculada). */
  worktreesOf(projectDirectory: string): Promise<ReadonlyArray<string>>;
  /** Fora de tudo: cópia só leitura fora do projeto, apagada ao fechar a aba; segredo provável é recusado. */
  copyForViewing(tabId: string, absolutePath: string): Promise<string>;
}

/** Worktrees e containers do projeto da aba (só leitura). */
export interface ResourcesGateway {
  forTab(tabId: string): Promise<ProjectResourcesDto>;
}

/** Gravações do navegador da aba: vídeo → GIF e fluxo desenhado no Quadro do workspace. */
export interface RecordingsGateway {
  toGif(video: string, output: string, options: { readonly fps: number; readonly width: number }): Promise<{ readonly frames: number; readonly bytes: number }>;
  addFlow(tabId: string, diagram: FlowDiagram): Promise<{ readonly workspaceId: string; readonly elements: number }>;
  /** Fatos do vídeo pelo ffmpeg do Playwright, para conferir antes de virar GIF. */
  inspectVideo?(video: string): Promise<VideoFacts>;
  /** Quadro do workspace da aba só em texto (itens e ligações), com filtro opcional. */
  eraseBoard?(tabId: string, request: BoardEraseRequest): Promise<{ readonly removed: ReadonlyArray<string> }>;
  readBoard?(tabId: string, filter?: string): Promise<BoardDigest>;
  /** Lembretes do workspace da aba (R79), que viram cartões na área "Lembretes" do Quadro. */
  reminders?: RemindersGateway;
}

/** Sempre o workspace da aba que chama: nunca recebe workspace nem caminho. */
export interface RemindersGateway {
  list(tabId: string): Promise<ReadonlyArray<WorkspaceReminder>>;
  add(tabId: string, input: { readonly title: string; readonly text?: string | undefined }): Promise<WorkspaceReminder>;
  update(tabId: string, id: string, patch: ReminderPatch): Promise<WorkspaceReminder>;
  remove(tabId: string, id: string): Promise<WorkspaceReminder>;
}

/** App local da aba: confere se o servidor responde e abre no navegador da aba (aba Navegador). */
export interface LocalAppGateway {
  open(tabId: string, url: string): Promise<{ readonly reachable: boolean; readonly status: number | null }>;
}

export interface FlowRunOutcome {
  readonly ok: boolean;
  readonly steps: number;
  readonly failedStep?: number | undefined;
  readonly tool?: string | undefined;
  readonly error?: string | undefined;
  readonly url?: string | undefined;
  readonly screenshot?: string | null | undefined;
  readonly ms?: number | undefined;
  readonly warning?: string | undefined;
}

/** Asserção final de um fluxo salvo (uma chave por item). */
export type FlowCheckRequest = { readonly url_contains: string } | { readonly text_visible: string } | { readonly text_hidden: string };

export interface FlowSaveRequest {
  readonly workspaceDirectory: string;
  readonly name: string;
  readonly drop: ReadonlyArray<number>;
  readonly checks: ReadonlyArray<FlowCheckRequest>;
  /** Parâmetro → valor digitado na exploração (vira `params.<nome>` no arquivo). */
  readonly params?: Readonly<Record<string, string>>;
}

export interface FlowSaveOutcome {
  readonly file: string;
  readonly steps: number;
  readonly verified: boolean;
  /** Só nomes de parâmetros e segredos aplicados, nunca valores. */
  readonly params: ReadonlyArray<string>;
  readonly secrets: ReadonlyArray<string>;
  readonly unmatched?: ReadonlyArray<string>;
}

/** Fluxos do navegador gravados e repetidos sem IA (`.bento/fluxos` da aba). */
export interface FlowsGateway {
  preview(tabId: string): ReadonlyArray<{ readonly tool: string; readonly code: string }>;
  save(tabId: string, input: FlowSaveRequest): Promise<FlowSaveOutcome>;
  list(workspaceDirectory: string): Promise<string[]>;
  run(tabId: string, workspaceDirectory: string, name: string, params?: Readonly<Record<string, string>>): Promise<FlowRunOutcome>;
}

/** Perfil de login: asserção que diz se a sessão vale e fluxo salvo que refaz o login. */
export interface SessionRequest {
  readonly profile: string;
  readonly check?: FlowCheckRequest | undefined;
  readonly loginFlow?: string | undefined;
}

/** Sessões nomeadas do navegador da aba (`.bento/sessoes`); nada de cookie volta para a IA. */
export interface SessionsGateway {
  save(tabId: string, workspaceDirectory: string, request: SessionRequest): Promise<{ profile: string; file: string; cookies: number; origins: number }>;
  use(
    tabId: string,
    workspaceDirectory: string,
    request: SessionRequest
  ): Promise<{ readonly profile: string; readonly restored: boolean; readonly renewed: boolean; readonly ok: boolean; readonly reason?: string }>;
}

export interface OpenedTab {
  readonly title: string;
  readonly directory: string;
  readonly worktrees: CreatedWorktrees['checkouts'];
  /** Claude da aba nova já rodando com o pedido; false = a aba abriu, mas o Claude só sobe quando a pessoa entrar. */
  readonly claudeStarted: boolean;
  /** Avisos da criação da worktree (ex.: base do servidor sem atualizar). */
  readonly notices?: ReadonlyArray<string>;
}

/** Worktree e aba nova pedidas pelo Claude da aba (sempre no projeto dela). */
export interface TabsGateway {
  createWorktree(tabId: string, wish: WorktreeWish): Promise<CreatedWorktrees>;
  openTab(tabId: string, request: { readonly title: string; readonly prompt: string; readonly folder: OpenTabFolderChoice }): Promise<OpenedTab>;
  /** Só lê: abas do registro (do workspace da aba ou, com `all`, de todos) e as sessões delas (R76). */
  listTabs?(tabId: string, all: boolean): Promise<OpenTabsDto>;
}

/** Pastas da aba: escrever só em `workspaceDirectory`; ver também em `projectDirectory`. */
export interface TabScope {
  readonly workspaceDirectory: string;
  /** Pasta vinculada ao projeto (mãe das worktrees); igual à da aba quando não há outra. */
  readonly projectDirectory: string;
}

export interface ToolContext extends TabScope {
  readonly tabId: string;
  readonly bridge: IdeBridge;
  readonly fileOrigin: FileOriginGateway;
  readonly resources: ResourcesGateway;
  readonly recordings: RecordingsGateway;
  readonly outsideFiles?: OutsideFilesGateway;
  /** Ausente quando o navegador da aba está desligado em Ferramentas. */
  readonly localApp?: LocalAppGateway;
  /** Ausente quando o navegador da aba está desligado em Ferramentas. */
  readonly flows?: FlowsGateway;
  /** Ausente quando o navegador da aba está desligado em Ferramentas. */
  readonly sessions?: SessionsGateway;
  /** Ausente quando o navegador da aba está desligado em Ferramentas. */
  readonly page?: PageGateway;
  /** Conta o nome de cada ferramenta chamada (sem argumentos). */
  readonly usage?: { record(tabId: string, name: string): void };
  readonly tabs?: TabsGateway;
  /** Espera antes de ler os problemas de um arquivo editado (testes usam 0). */
  readonly settleMs?: number;
  /** Aviso (uma vez por aba) para o Claude que abriu com o catálogo antigo de ferramentas (R75). */
  readonly launchNotice?: () => Promise<string | null>;
}

export interface McpTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  run(args: unknown, context: ToolContext): Promise<string>;
}

export const NO_ARGS_SCHEMA = { type: 'object', properties: {} } as const;

/** Gateways opcionais do servidor: os do navegador somem com ele desligado em Ferramentas; `tabs` é worktree e aba nova. */
export interface BrowserGateways {
  readonly tabs?: TabsGateway;
  readonly localApp?: LocalAppGateway;
  readonly flows?: FlowsGateway;
  readonly sessions?: SessionsGateway;
  readonly page?: PageGateway;
}
