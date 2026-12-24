import os from 'node:os';
import path from 'node:path';
import { type ClaudeBinaryResolver, type JsonFileClaudeAccountRepository } from '../features/claude-accounts';
import { findTabsWithStaleBrowserMcp } from '../features/browser-preview';
import { FileTouchLogAdapter, TabClaimsLogAdapter } from '../features/code-review';
import { GitFileOriginAdapter, IdeMcpRuntime, OutsideFilesAdapter, type TabsGateway } from '../features/ide-mcp';
import { buildBrowserFlows } from './buildBrowserFlows';
import { buildClaudeLaunches, type ClaudeLaunchesWiring } from './buildClaudeLaunches';
import { claudeSessionName, type GetProjectResourcesUseCase, GetToolsSettingsUseCase, UpdateToolsSettingsUseCase, type WorkspaceRepository } from '@bento/core-domain';
import { type ResourcesIpcController } from '../features/resources';
import { type WorktreeComposeEnvAdapter } from '../features/worktree-compose';
import { JsonFileToolsSettingsRepository, ToolsSettingsIpcController } from '../features/tools-settings';
import {
  ClaudeConversations,
  ClaudeHibernation,
  ClaudeTerminalLauncher,
  type JsonFileTaskTabRepository,
  type LruWebContentsViewPool,
  type MemorySource,
  projectRootOf,
  type SessionSnapshots,
  readClaudeVersion,
  type SessionTerminals,
  SharedProjectMemory
} from '../features/task-tabs';
import { resolveEnvOrConfigFile } from './bentoPaths';
import { type BrowserPreviewWiring, buildBrowserPreview } from './buildBrowserPreview';
import { buildCommandMirror } from './buildCommandMirror';
import { browserToolHookEntries, type CommandHistory, commandMirrorHookEntries, conversationHookEntries, type CommandMirrorIpcController, type HookEntries, mergeHookEntries } from '../features/command-mirror';
import { type BentoDiagnosticsLogger } from '../features/diagnostics';
import { buildRecordings } from './buildRecordings';
import { buildResources } from './buildResources';
import { linkWorktreeCompose } from './linkWorktreeCompose';
import { systemRunningProcesses } from './systemBrowser';
import { systemGit } from './systemGit';
import { systemClaudeHooks } from './systemPrograms';
import { systemOutlivingLaunch, systemSessions } from './systemSessions';

export interface ClaudeTerminalWiringDeps {
  readonly terminalGateway: SessionTerminals;
  readonly tmuxSocketPath: string;
  readonly binaryResolver: ClaudeBinaryResolver;
  readonly claudeRepo: JsonFileClaudeAccountRepository;
  readonly taskTabRepo: JsonFileTaskTabRepository;
  readonly workspaceRepo: WorkspaceRepository;
  readonly viewPool: LruWebContentsViewPool;
  readonly mcpDirectory: string;
  /** Pasta dos perfis temporários do navegador headless de cada aba. */
  readonly browserProfileRoot: string;
  /** `tools-settings.json` (tela "Ferramentas"). */
  readonly toolsSettingsPath: string;
  /** `~/.config/bento/claude-memory`: memória do Claude compartilhada por projeto. */
  readonly claudeMemoryDir: string;
  readonly logger?: Pick<BentoDiagnosticsLogger, 'info' | 'error'>;
  /** `create_worktree` e `open_tab` (ligados depois, quando as abas existem). */
  readonly tabs?: TabsGateway;
}

/** O que o `buildClaudeTerminal` entrega ao container. */
interface ClaudeTerminalWiring {
  readonly claudeTerminal: ClaudeTerminalLauncher;
  readonly ideMcp: IdeMcpRuntime;
  readonly browserPreview: BrowserPreviewWiring;
  readonly toolsSettingsIpc: ToolsSettingsIpcController;
  /** Registro dos arquivos tocados pelo Claude (ordem da Revisão), um por pasta de aba. */
  readonly touchLog: FileTouchLogAdapter;
  /** O que o Claude de cada aba mexeu fora da pasta dela (lista "Modificados"). */
  readonly tabClaims: TabClaimsLogAdapter;
  /** Encerra o Claude parado de abas hibernadas; a aba reabre com `--continue`. */
  readonly claudeHibernation: ClaudeHibernation;
  /** Tela "Recursos" (o mesmo use case atende a ferramenta `list_environment_resources`). */
  readonly resourcesIpc: ResourcesIpcController;
  /** Terminais que espelham os comandos do Claude de cada aba. */
  readonly commandMirrorIpc: CommandMirrorIpcController;
  /** O que sai quando a aba fecha: histórico de comandos, fotos das telas e cópias de arquivos de fora. */
  readonly tabLeftovers: { remove(tabId: string): Promise<void> };
  /** Fotos das telas dos terminais (a cada 15 min e ao fechar o app; voltam depois de reiniciar). */
  readonly sessionSnapshots: SessionSnapshots;
  /** Ambiente do compose da sessão tmux de aba em worktree criada pelo `create_worktree` ou adotada (R69). */
  readonly worktreeCompose: WorktreeComposeEnvAdapter;
}

/** Liga o terminal do Claude Code ao servidor MCP do IDE (ferramentas que abrem arquivos etc.). */
export function buildClaudeTerminal(deps: ClaudeTerminalWiringDeps): ClaudeTerminalWiring {
  const touchDir = resolveEnvOrConfigFile('BENTO_REVIEW_TOUCH_DIR', 'review-touches');
  const touchLog = new FileTouchLogAdapter(touchDir, systemClaudeHooks);
  const tabClaims = new TabClaimsLogAdapter(touchDir, systemClaudeHooks);
  const toolsSettings = new JsonFileToolsSettingsRepository(deps.toolsSettingsPath);
  const resources = buildResources(deps);
  linkWorktreeCompose(deps.terminalGateway, resources.worktreeCompose, deps.taskTabRepo, deps.logger);
  const commandMirror = buildCommandMirror({ ...deps, settings: () => toolsSettings.readOrDefault() });
  const conversations = buildConversations(deps);
  const launches = buildClaudeLaunches(deps.taskTabRepo);
  const { ideMcp, browserPreview, toolsSettingsIpc, outsideFiles } = buildIdeTools({ ...deps, launches }, toolsSettings, resources.useCase, (tabId, body) => {
    conversations.observe(tabId, body);
    commandMirror.mirror.handle(tabId, body);
  });
  const browser = browserPreview.registry;
  const probe = systemSessions.agentProbe;
  const claudeHibernation = new ClaudeHibernation({
    listTabs: () => deps.taskTabRepo.findAll(),
    probe,
    killSession: (name) => deps.terminalGateway.killSession(name),
    closeCommandTerminals: (tabId) => commandMirror.mirror.close(tabId, null),
    markFile: resolveEnvOrConfigFile('BENTO_CLAUDE_RESUME_PATH', 'claude-resume.json')
  });
  const sharedMemory = new SharedProjectMemory({
    baseDir: deps.claudeMemoryDir,
    sources: () => claudeMemorySources(deps.claudeRepo)
  });
  const claudeTerminal = new ClaudeTerminalLauncher({
    prepareMemoryDirectory: (workspaceDirectory) => sharedMemory.prepare(workspaceDirectory),
    prepareHooks: tabHooks(touchLog, tabClaims, ideMcp),
    takeResume: (tabSessionName) => claudeHibernation.takeResume(tabSessionName),
    resumeLinks: { mark: (name) => claudeHibernation.markLinked(name), isLinked: (name) => claudeHibernation.isLinked(name) },
    conversations,
    terminalGateway: deps.terminalGateway,
    sessionExists: (name) => deps.terminalGateway.hasSession(name),
    socketPath: deps.tmuxSocketPath,
    findClaudeBinary: () => deps.binaryResolver.findBinary('claude'),
    readClaudeVersion,
    getActiveAccount: () => deps.claudeRepo.getActiveAccountSummary(),
    isClaudeRunning: async (name) => (await probe.probeAll([name])).get(name)?.claudeRunning === true,
    getToolsSettings: () => toolsSettings.readOrDefault(),
    prepareMcpConfig: mcpConfigPreparer(browser, ideMcp),
    findTabsWithStaleBrowser: () => findTabsWithStaleBrowserMcp(systemRunningProcesses),
    launches: launches.stamps
  });
  const resourcesIpc = resources.ipc;
  return { claudeTerminal, ideMcp, browserPreview, toolsSettingsIpc, touchLog, tabClaims, claudeHibernation, resourcesIpc, commandMirrorIpc: commandMirror.ipc, tabLeftovers: leftoversOf(commandMirror.history, commandMirror.snapshots, outsideFiles, resources.worktreeCompose), sessionSnapshots: commandMirror.snapshots, worktreeCompose: resources.worktreeCompose };
}

/** Conversa do Claude de cada aba (`--session-id`/`--resume`); na abertura, sai a de abas fechadas. */
function buildConversations(deps: ClaudeTerminalWiringDeps): ClaudeConversations {
  const conversations = new ClaudeConversations(resolveEnvOrConfigFile('BENTO_CLAUDE_CONVERSATIONS_PATH', 'claude-conversations.json'));
  void deps.taskTabRepo
    .findAll()
    .then((tabs) => conversations.forgetExcept(new Set(tabs.map((tab) => tab.id))))
    .catch(() => undefined);
  return conversations;
}

/** Hooks do Claude da aba: registro da Revisão (arquivos tocados) e espelho de comandos no terminal. */
function tabHooks(touchLog: FileTouchLogAdapter, tabClaims: TabClaimsLogAdapter, ideMcp: IdeMcpRuntime) {
  return async (workspaceDirectory: string, tabId: string): Promise<HookEntries> => {
    const review = (await touchLog.hookSettings(workspaceDirectory, await tabClaims.hookEntries(workspaceDirectory))) as HookEntries;
    const auth = await ideMcp.writeHookAuth(tabId).catch(() => null);
    if (!auth) {
      return mergeHookEntries(review);
    }
    const notify = systemClaudeHooks.notify(auth.url, auth.headerFile);
    const browser = browserToolHookEntries(systemClaudeHooks.notify(auth.browserUrl, auth.headerFile));
    return mergeHookEntries(review, commandMirrorHookEntries(notify, systemClaudeHooks.shellTools), conversationHookEntries(notify), browser);
  };
}

/** MCP do IDE, navegador da aba e tela Ferramentas (desligar o navegador fecha os abertos). */
function buildIdeTools(
  deps: ClaudeTerminalWiringDeps & { readonly launches: ClaudeLaunchesWiring },
  toolsSettings: JsonFileToolsSettingsRepository,
  resources: GetProjectResourcesUseCase,
  commandHook: (tabId: string, body: unknown) => void
) {
  // O navegador nasce depois do MCP (lê a porta que o MCP guardou); a ferramenta o acha na hora da chamada.
  let registry: BrowserPreviewWiring['registry'] | null = null;
  const outsideFiles = buildOutsideFiles(deps);
  const ideMcp = new IdeMcpRuntime({
    ...buildBrowserFlows({ directory: deps.mcpDirectory, registry: () => registry, showBrowser: (tabId) => deps.viewPool.openBrowserTab(tabId, true) }),
    directory: deps.mcpDirectory,
    bridge: { call: (tabId, method, params) => deps.viewPool.callIde(tabId, method, params) },
    resolveTab: async (tabId) => {
      const tab = await deps.taskTabRepo.findById(tabId);
      // Pasta vinculada: mesma raiz que a memória compartilhada usa (worktree → checkout principal).
      return tab ? { workspaceDirectory: tab.workspaceDirectory, projectDirectory: await projectRootOf(tab.workspaceDirectory) } : null;
    },
    fileOrigin: new GitFileOriginAdapter(systemGit),
    outsideFiles,
    resources: { forTab: (tabId) => resources.execute(tabId, { measureDisk: false }) },
    commandHooks: commandHook,
    outlive: systemOutlivingLaunch,
    launchNotice: deps.launches.notice,
    ...(deps.tabs ? { tabs: deps.tabs } : {}),
    recordings: buildRecordings({ taskTabRepo: deps.taskTabRepo, workspaceRepo: deps.workspaceRepo, sendToHost: (channel, payload) => deps.viewPool.sendToHost(channel, payload) })
  });
  const browserPreview = buildBrowserPreview({
    taskTabRepo: deps.taskTabRepo,
    profileRoot: deps.browserProfileRoot,
    views: deps.viewPool,
    isEnabled: async () => (await toolsSettings.readOrDefault()).browserEnabled,
    storedPort: (tabId) => ideMcp.readBrowserPort(tabId)
  });
  const browser = browserPreview.registry;
  registry = browser;
  void restoreBrowserPorts(deps, browser);
  // Desligar o navegador fecha os que estão abertos; o Claude de cada aba deixa de usá-lo no ↺.
  const toolsSettingsIpc = new ToolsSettingsIpcController(
    new GetToolsSettingsUseCase(toolsSettings),
    new UpdateToolsSettingsUseCase(toolsSettings, async (settings) => {
      if (!settings.browserEnabled) {
        await browser.stopAll();
      }
    })
  );
  return { ideMcp, browserPreview, toolsSettingsIpc, outsideFiles };
}

/** Claude que sobreviveu ao reinício do Bento (sessão tmux viva) volta a achar o navegador da aba. */
async function restoreBrowserPorts(deps: ClaudeTerminalWiringDeps, browser: BrowserPreviewWiring['registry']): Promise<void> {
  const tabs = await deps.taskTabRepo.findAll().catch(() => []);
  const alive = await Promise.all(
    tabs.map(async (tab) => ((await deps.terminalGateway.hasSession(claudeSessionName(tab.tmuxSessionName))) ? tab.id : null))
  );
  await browser.restore(alive.filter((id): id is string => id !== null));
}

/** Config MCP da aba. Navegador ligado: só reserva a porta (o Chromium sobe quando o MCP conectar). */
function mcpConfigPreparer(browser: BrowserPreviewWiring['registry'], ideMcp: IdeMcpRuntime) {
  return async (tabId: string, options: { readonly browser: boolean; readonly browserLean?: boolean }): Promise<string> => {
    if (!options.browser) {
      await browser.stop(tabId).catch(() => undefined);
      return ideMcp.writeConfigForTab(tabId, null);
    }
    // Porta ocupada: o Claude abre do mesmo jeito, só sem o navegador.
    const endpoint = await browser.reserve(tabId).catch(() => null);
    return ideMcp.writeConfigForTab(tabId, endpoint, { lean: options.browserLean === true });
  };
}

/** De onde vem a memória antiga: cada conta de login do Bento e a pasta padrão `~/.claude` (só leitura). */
async function claudeMemorySources(claudeRepo: JsonFileClaudeAccountRepository): Promise<MemorySource[]> {
  const accounts = (await claudeRepo.findAll()).flatMap((account) =>
    account.configDir ? [{ label: account.label.value, configDir: account.configDir }] : []
  );
  const defaultDir = process.env['CLAUDE_CONFIG_DIR']?.trim() || path.join(os.homedir(), '.claude');
  return [...accounts, { label: 'Claude padrão', configDir: defaultDir }];
}

/** Cópias só leitura de arquivos fora do projeto; na abertura, saem as de abas que já não existem. */
function buildOutsideFiles(deps: ClaudeTerminalWiringDeps): OutsideFilesAdapter {
  const outsideFiles = new OutsideFilesAdapter({ copiesRoot: resolveEnvOrConfigFile('BENTO_OUTSIDE_COPIES_DIR', 'copias-fora-da-aba'), home: os.homedir(), git: systemGit });
  void deps.taskTabRepo
    .findAll()
    .then((tabs) => outsideFiles.pruneExcept(new Set(tabs.map((tab) => tab.id))))
    .catch(() => undefined);
  return outsideFiles;
}

function leftoversOf(history: CommandHistory, snapshots: SessionSnapshots, outsideFiles: OutsideFilesAdapter, compose: WorktreeComposeEnvAdapter): { remove(tabId: string): Promise<void> } {
  return {
    remove: async (tabId) => {
      await Promise.all([history.remove(tabId), snapshots.remove(tabId), outsideFiles.removeTab(tabId), compose.remove(tabId)].map((done) => done.catch(() => undefined)));
    }
  };
}
