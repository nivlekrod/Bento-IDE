import { type TabShortcut } from '../keyboard/tabShortcuts';
import {
  type OpenTaskTabInput,
  type CloseTaskTabOutput,
  type TabActivationResult,
  type TaskTabDto,
  type UnlinkSharedPathsOutput
} from '@bento/core-domain';
import { type IpcResponse } from './ipc-response';

export const TASK_TAB_IPC_CHANNELS = {
  LIST: 'bento:task-tabs:list',
  OPEN: 'bento:task-tabs:open',
  SWITCH: 'bento:task-tabs:switch',
  PRELOAD_VIEW: 'bento:task-tabs:preload-view',
  CLOSE: 'bento:task-tabs:close',
  RENAME: 'bento:task-tabs:rename',
  HIDE_VIEWS: 'bento:task-tabs:hide-views',
  CAPTURE_VIEW: 'bento:task-tabs:capture-view',
  SET_RIGHT_INSET: 'bento:task-tabs:set-right-inset',
  ACTIVE_FILE_CHANGED: 'bento:task-tabs:active-file-changed',
  TAB_SHORTCUT: 'bento:task-tabs:tab-shortcut',
  TOGGLE_TERMINAL: 'bento:task-tabs:toggle-terminal',
  OPEN_BROWSER: 'bento:task-tabs:open-browser',
  OPEN_FILE_IN_EDITOR: 'bento:task-tabs:open-file-in-editor',
  RUN_COMMAND_IN_TERMINAL: 'bento:task-tabs:run-command-in-terminal',
  UNLINK_SHARED_PATHS: 'bento:task-tabs:unlink-shared-paths',
  LIST_AUTOMATIC_SHARES: 'bento:task-tabs:list-automatic-shares',
  SET_CLAUDE_TERMINAL: 'bento:task-tabs:set-claude-terminal',
  /** Main → barra do Bento: largura real do painel do Claude CLI, com a aba dona (vinda do remetente). */
  CLAUDE_PANEL_WIDTH_CHANGED: 'bento:task-tabs:claude-panel-width-changed',
  /** Main → barra do Bento: a lista de abas do projeto mudou por fora (`open_tab`, `create_worktree`); a ativa não muda. */
  TABS_CHANGED: 'bento:task-tabs:tabs-changed'
} as const;

export interface AutomaticShare {
  readonly path: string;
  /** link = symlink para a raiz; copy = cópia independente por worktree. */
  readonly mode: 'link' | 'copy';
  readonly note: string;
}

/** Pedido de nova aba: o mesmo formato da entrada do use case. */
export type OpenTabRequest = OpenTaskTabInput;

/** Escolha do "+": branch de origem (repositório único) ou repositórios do ambiente (pasta mãe). */
export type NewTabChoice = Pick<OpenTabRequest, 'baseBranch' | 'repositories' | 'existingWorktreeDirectory'>;

/** Aba que hospeda o terminal do Claude Code (o main só aceita sessões `bento_*` existentes). */
export interface ClaudeTerminalTabRef {
  readonly tabId: string;
  readonly tmuxSessionName: string;
  readonly workspaceDirectory: string;
  readonly index: number;
  readonly portOffset: number;
}

export interface SetClaudeTerminalRequest {
  readonly visible: boolean;
  /** Largura do painel do terminal: a última real do projeto; antes do primeiro uso, a do chat. */
  readonly widthPx: number;
  readonly tab: ClaudeTerminalTabRef;
  /** Recria a sessão do Claude (usa a conta ativa agora). Só por ação explícita da pessoa. */
  readonly restart?: boolean;
  /** Com `restart`: o Claude novo volta à mesma conversa (`--continue`). */
  readonly resume?: boolean;
}

export interface SetClaudeTerminalResult {
  /** Conta com a qual a sessão do Claude foi iniciada; null se não houver conta ou se for desconhecida. */
  readonly accountLabel: string | null;
  /** O Claude aberto usa um navegador de uma versão do Bento que já saiu do disco: precisa reabrir. */
  readonly browserOutdated: boolean;
  /** Versão do Claude Code mais velha que a mínima do Bento; null se está em dia. */
  readonly claudeOutdated: string | null;
  /** O Claude aberto não vê as ferramentas novas do bento-ide: versão do Bento com que abriu ("anterior" = desconhecida). */
  readonly toolsOutdated: string | null;
}

export interface TabsChangedEvent {
  readonly projectId: string;
}

export interface ClaudePanelWidthEvent {
  readonly tabId: string;
  readonly widthPx: number;
}

export interface TaskTabsBridgeApi {
  list(projectId: string): Promise<IpcResponse<ReadonlyArray<TaskTabDto>>>;
  open(input: OpenTabRequest): Promise<IpcResponse<TabActivationResult>>;
  switch(tabId: string): Promise<IpcResponse<TabActivationResult>>;
  /** Carrega escondida a view da aba que o projeto abriria (antes do clique); true se começou a carregar. */
  preloadView(projectId: string, preferredTabId?: string): Promise<IpcResponse<boolean>>;
  close(tabId: string, force?: boolean): Promise<IpcResponse<CloseTaskTabOutput>>;
  /** `branches`: "Renomear tarefa", troca também a branch da aba em todos os repositórios (`git branch -m`). */
  rename(tabId: string, title: string, branches?: boolean): Promise<IpcResponse<TaskTabDto>>;
  hideViews(): Promise<IpcResponse<void>>;
  /** Foto (data URL PNG) da view ativa do Theia, para servir de fundo enquanto ela está escondida. */
  captureView(): Promise<IpcResponse<string | null>>;
  setRightInset(widthPx: number): Promise<IpcResponse<void>>;
  toggleTerminal(): Promise<IpcResponse<void>>;
  /** Abre (ou traz para frente) a aba "Navegador" no editor do Theia da aba ativa. */
  openBrowser(): Promise<IpcResponse<void>>;
  openFileInEditor(workspaceDirectory: string, reference: string): Promise<IpcResponse<void>>;
  /** Digita o comando no terminal da aba ativa. Só executa (Enter) quando `execute` for true. */
  runCommandInTerminal(command: string, execute?: boolean): Promise<IpcResponse<void>>;
  unlinkSharedPaths(
    projectId: string,
    projectRootPath: string,
    paths: ReadonlyArray<string>
  ): Promise<IpcResponse<UnlinkSharedPathsOutput>>;
  listAutomaticShares(projectRootPath: string): Promise<IpcResponse<ReadonlyArray<AutomaticShare>>>;
  setClaudeTerminal(request: SetClaudeTerminalRequest): Promise<IpcResponse<SetClaudeTerminalResult>>;
  onActiveFileChanged(listener: (fileName: string | null) => void): () => void;
  /** Alt+número ou Alt+T digitado dentro do editor/terminal da aba (a view do Theia não chega ao shell). */
  onTabShortcut(listener: (shortcut: TabShortcut) => void): () => void;
  onClaudePanelWidth(listener: (event: ClaudePanelWidthEvent) => void): () => void;
  onTabsChanged(listener: (event: TabsChangedEvent) => void): () => void;
}
