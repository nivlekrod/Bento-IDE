import { type TabShortcut } from '../shared/keyboard/tabShortcuts';
import { contextBridge, ipcRenderer } from 'electron';
import { type ClaudeModelId, type RepositorySettingsMap } from '@bento/core-domain';
import {
  CHAT_IPC_CHANNELS,
  type ChatActivityEvent,
  type SendChatMessageRequest
} from '../shared/contracts/chat-ipc';
import {
  type ActiveClaudeSessionSelection,
  CLAUDE_ACCOUNT_IPC_CHANNELS
} from '../shared/contracts/claude-accounts-ipc';
import { agentsBridge } from './agentsBridge';
import { appUpdateBridge } from './appUpdateBridge';
import { projectSkillsBridge } from './projectSkillsBridge';
import { RESOURCES_IPC_CHANNELS } from '../shared/contracts/resources-ipc';
import { BROWSER_ACTIVITY_IPC_CHANNELS, type BrowserActivityDto } from '../shared/contracts/browser-activity-ipc';
import { TOOLS_SETTINGS_IPC_CHANNELS } from '../shared/contracts/tools-settings-ipc';
import { CODE_REVIEW_IPC_CHANNELS } from '../shared/contracts/code-review-ipc';
import {
  DIAGNOSTICS_IPC_CHANNELS,
  type RendererErrorReport
} from '../shared/contracts/diagnostics-ipc';
import {
  type OpenTabRequest,
  type ClaudePanelWidthEvent,
  type TabsChangedEvent,
  type SetClaudeTerminalRequest,
  TASK_TAB_IPC_CHANNELS
} from '../shared/contracts/task-tabs-ipc';
import {
  type BentoApi,
  WORKSPACE_IPC_CHANNELS
} from '../shared/contracts/workspaces-ipc';
import { WINDOW_CONTROLS_IPC_CHANNELS } from '../shared/contracts/window-controls-ipc';

/** Evento main → renderer: devolve a função que para de ouvir. */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: unknown, payload: T) => listener(payload);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const bentoApi: BentoApi = {
  workspaces: {
    list: () => ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.LIST),
    create: (name: string) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.CREATE, { name }),
    pickAndAttachProject: (workspaceId: string) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.PICK_AND_ATTACH_PROJECT, {
        workspaceId
      }),
    removeProject: (workspaceId: string, projectId: string) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.REMOVE_PROJECT, {
        workspaceId,
        projectId
      }),
    delete: (workspaceId: string) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.DELETE, { workspaceId }),
    listProjectBranches: (workspaceId: string, projectId: string, repositoryPath?: string) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.LIST_PROJECT_BRANCHES, {
        workspaceId,
        projectId,
        repositoryPath
      }),
    listProjectRepositories: (workspaceId: string, projectId: string) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.LIST_PROJECT_REPOSITORIES, { workspaceId, projectId }),
    setMainBranches: (workspaceId: string, projectId: string, branches: ReadonlyArray<string>) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.SET_MAIN_BRANCHES, {
        workspaceId,
        projectId,
        branches
      }),
    setRepositorySettings: (workspaceId: string, projectId: string, settings: RepositorySettingsMap) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.SET_REPOSITORY_SETTINGS, {
        workspaceId,
        projectId,
        settings
      }),
    setSharedPaths: (workspaceId: string, projectId: string, paths: ReadonlyArray<string>) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.SET_SHARED_PATHS, { workspaceId, projectId, paths }),
    reorder: (orderedIds: ReadonlyArray<string>) => ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.REORDER, { orderedIds }),
    setColor: (workspaceId: string, color: string | null) => ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.SET_COLOR, { workspaceId, color }),
    pickSharedPath: (projectPath: string) =>
      ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.PICK_SHARED_PATH, { projectPath })
  },
  taskTabs: {
    list: (projectId: string) =>
      ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.LIST, { projectId }),
    open: (input: OpenTabRequest) =>
      ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.OPEN, input),
    unlinkSharedPaths: (projectId: string, projectRootPath: string, paths: ReadonlyArray<string>) =>
      ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.UNLINK_SHARED_PATHS, { projectId, projectRootPath, paths }),
    listAutomaticShares: (projectRootPath: string) =>
      ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.LIST_AUTOMATIC_SHARES, { projectRootPath }),
    switch: (tabId: string) => ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.SWITCH, { tabId }),
    preloadView: (projectId: string, preferredTabId?: string) => ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.PRELOAD_VIEW, { projectId, preferredTabId }),
    close: (tabId: string, force?: boolean) =>
      ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.CLOSE, { tabId, force }),
    rename: (tabId: string, title: string, branches?: boolean) =>
      ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.RENAME, { tabId, title, branches }),
    hideViews: () => ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.HIDE_VIEWS),
    captureView: () => ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.CAPTURE_VIEW),
    setRightInset: (widthPx: number) =>
      ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.SET_RIGHT_INSET, { widthPx }),
    toggleTerminal: () => ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.TOGGLE_TERMINAL),
    openBrowser: () => ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.OPEN_BROWSER),
    openFileInEditor: (workspaceDirectory: string, reference: string) =>
      ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.OPEN_FILE_IN_EDITOR, { workspaceDirectory, reference }),
    runCommandInTerminal: (command: string, execute = false) =>
      ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.RUN_COMMAND_IN_TERMINAL, { command, execute }),
    setClaudeTerminal: (request: SetClaudeTerminalRequest) =>
      ipcRenderer.invoke(TASK_TAB_IPC_CHANNELS.SET_CLAUDE_TERMINAL, request),
    onActiveFileChanged: (listener: (fileName: string | null) => void) => subscribe<string | null>(TASK_TAB_IPC_CHANNELS.ACTIVE_FILE_CHANGED, listener),
    onTabShortcut: (listener: (shortcut: TabShortcut) => void) => subscribe<TabShortcut>(TASK_TAB_IPC_CHANNELS.TAB_SHORTCUT, listener),
    onClaudePanelWidth: (listener: (event: ClaudePanelWidthEvent) => void) => subscribe<ClaudePanelWidthEvent>(TASK_TAB_IPC_CHANNELS.CLAUDE_PANEL_WIDTH_CHANGED, listener),
    onTabsChanged: (listener: (event: TabsChangedEvent) => void) => subscribe<TabsChangedEvent>(TASK_TAB_IPC_CHANNELS.TABS_CHANGED, listener)
  },
  claudeAccounts: {
    list: () => ipcRenderer.invoke(CLAUDE_ACCOUNT_IPC_CHANNELS.LIST),
    registerOAuth: (label: string, defaultModel?: ClaudeModelId) =>
      ipcRenderer.invoke(CLAUDE_ACCOUNT_IPC_CHANNELS.REGISTER_OAUTH, {
        label,
        defaultModel
      }),
    registerToken: (label: string, apiToken: string, defaultModel?: ClaudeModelId) =>
      ipcRenderer.invoke(CLAUDE_ACCOUNT_IPC_CHANNELS.REGISTER_TOKEN, {
        label,
        apiToken,
        defaultModel
      }),
    setWorkspaceDefault: (workspaceId: string, accountId: string | null) =>
      ipcRenderer.invoke(CLAUDE_ACCOUNT_IPC_CHANNELS.SET_WORKSPACE_DEFAULT, {
        workspaceId,
        accountId
      }),
    setActiveSession: (selection: ActiveClaudeSessionSelection) =>
      ipcRenderer.invoke(CLAUDE_ACCOUNT_IPC_CHANNELS.SET_ACTIVE_SESSION, selection),
    launchLogin: (accountId: string) =>
      ipcRenderer.invoke(CLAUDE_ACCOUNT_IPC_CHANNELS.LAUNCH_LOGIN, { accountId }),
    remove: (accountId: string) =>
      ipcRenderer.invoke(CLAUDE_ACCOUNT_IPC_CHANNELS.REMOVE, { accountId }),
    listModels: (accountId: string | null) =>
      ipcRenderer.invoke(CLAUDE_ACCOUNT_IPC_CHANNELS.LIST_MODELS, { accountId }),
    getUsage: (accountId: string | null, workspaceDirectory: string) =>
      ipcRenderer.invoke(CLAUDE_ACCOUNT_IPC_CHANNELS.GET_USAGE, { accountId, workspaceDirectory })
  },
  windowControls: {
    minimize: () => ipcRenderer.invoke(WINDOW_CONTROLS_IPC_CHANNELS.MINIMIZE),
    toggleMaximize: () => ipcRenderer.invoke(WINDOW_CONTROLS_IPC_CHANNELS.TOGGLE_MAXIMIZE),
    close: () => ipcRenderer.invoke(WINDOW_CONTROLS_IPC_CHANNELS.CLOSE)
  },
  codeReview: {
    getSummary: (workspaceDirectory: string) =>
      ipcRenderer.invoke(CODE_REVIEW_IPC_CHANNELS.GET_SUMMARY, { workspaceDirectory }),
    getFileDiff: (workspaceDirectory: string, relativePath: string) =>
      ipcRenderer.invoke(CODE_REVIEW_IPC_CHANNELS.GET_FILE_DIFF, {
        workspaceDirectory,
        relativePath
      }),
    acceptFile: (workspaceDirectory: string, relativePath: string) =>
      ipcRenderer.invoke(CODE_REVIEW_IPC_CHANNELS.ACCEPT_FILE, {
        workspaceDirectory,
        relativePath
      }),
    rejectFile: (workspaceDirectory: string, relativePath: string) =>
      ipcRenderer.invoke(CODE_REVIEW_IPC_CHANNELS.REJECT_FILE, {
        workspaceDirectory,
        relativePath
      }),
    acceptAll: (workspaceDirectory: string) =>
      ipcRenderer.invoke(CODE_REVIEW_IPC_CHANNELS.ACCEPT_ALL, { workspaceDirectory })
  },
  chat: {
    onActivity: (listener) => subscribe<ChatActivityEvent>(CHAT_IPC_CHANNELS.ACTIVITY, listener),
    sendMessage: (request: SendChatMessageRequest) =>
      ipcRenderer.invoke(CHAT_IPC_CHANNELS.SEND_MESSAGE, request),
    listWorkspaceEntries: (workspaceDirectory: string, query: string) =>
      ipcRenderer.invoke(CHAT_IPC_CHANNELS.LIST_WORKSPACE_ENTRIES, {
        workspaceDirectory,
        query
      }),
    listSlashItems: (workspaceDirectory: string) =>
      ipcRenderer.invoke(CHAT_IPC_CHANNELS.LIST_SLASH_ITEMS, { workspaceDirectory })
  },
  diagnostics: {
    listLogs: () => ipcRenderer.invoke(DIAGNOSTICS_IPC_CHANNELS.LIST_LOGS),
    clearLogs: () => ipcRenderer.invoke(DIAGNOSTICS_IPC_CHANNELS.CLEAR_LOGS),
    reportRendererError: (report: RendererErrorReport) =>
      ipcRenderer.invoke(DIAGNOSTICS_IPC_CHANNELS.REPORT_RENDERER_ERROR, report)
  },
  agents: agentsBridge(subscribe),
  resources: {
    get: (tabId) => ipcRenderer.invoke(RESOURCES_IPC_CHANNELS.GET, { tabId }),
    lastReading: (tabId) => ipcRenderer.invoke(RESOURCES_IPC_CHANNELS.LAST_READING, { tabId }),
    reclaim: (tabId, itemId) => ipcRenderer.invoke(RESOURCES_IPC_CHANNELS.RECLAIM, { tabId, itemId }),
    setContainerRunning: (tabId, name, running) => ipcRenderer.invoke(RESOURCES_IPC_CHANNELS.SET_CONTAINER_RUNNING, { tabId, name, running }),
    removeVolume: (tabId, name) => ipcRenderer.invoke(RESOURCES_IPC_CHANNELS.REMOVE_VOLUME, { tabId, name }),
    removeWorktree: (tabId, directory, force) => ipcRenderer.invoke(RESOURCES_IPC_CHANNELS.REMOVE_WORKTREE, { tabId, directory, force }),
    watchChanges: (listener) => {
      const unsubscribe = subscribe<undefined>(RESOURCES_IPC_CHANNELS.CHANGED, () => listener());
      void ipcRenderer.invoke(RESOURCES_IPC_CHANNELS.WATCH);
      // Para de ouvir e avisa o main (o último a sair encerra o `docker events`).
      return () => void Promise.all([unsubscribe(), ipcRenderer.invoke(RESOURCES_IPC_CHANNELS.UNWATCH)]);
    }
  },
  toolsSettings: {
    get: () => ipcRenderer.invoke(TOOLS_SETTINGS_IPC_CHANNELS.GET),
    set: (patch) => ipcRenderer.invoke(TOOLS_SETTINGS_IPC_CHANNELS.SET, patch)
  },
  projectSkills: projectSkillsBridge(),
  appUpdate: appUpdateBridge(subscribe),
  browserActivity: {
    onActivity: (listener) => subscribe<BrowserActivityDto>(BROWSER_ACTIVITY_IPC_CHANNELS.EVENT, listener)
  }
};

contextBridge.exposeInMainWorld('bentoApi', bentoApi);
