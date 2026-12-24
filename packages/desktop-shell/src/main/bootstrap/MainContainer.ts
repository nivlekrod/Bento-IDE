import os from 'node:os';
import path from 'node:path';
import { DEFAULT_MAX_ACTIVE_VIEWS, LruViewSlotPolicy, viewLimitForAvailableMemory } from '@bento/core-domain';
import { type BrowserWindow } from 'electron';
import { type AgentsIpcController } from '../features/agents';
import { type ResourcesIpcController } from '../features/resources';
import { BentoChatIpcController } from '../features/chat-ux';
import {
  type ClaudeAccountIpcController,
  ClaudeBinaryResolver,
  JsonFileClaudeAccountRepository
} from '../features/claude-accounts';
import { type ChangedFilesFeed, type CodeReviewIpcController } from '../features/code-review';
import { BentoDiagnosticsLogger, DiagnosticsIpcController } from '../features/diagnostics';
import { type IdeMcpRuntime } from '../features/ide-mcp';
import {
  type ClaudeHibernation,
  GitCliWorktreeAdapter,
  JsonFileTaskTabRepository,
  LruWebContentsViewPool,
  type SessionSnapshots,
  type TheiaBackendProcessManager
} from '../features/task-tabs';
import { type ToolsSettingsIpcController } from '../features/tools-settings';
import { type ProjectSkillsIpcController } from '../features/project-skills';
import {
  CryptoIdGenerator,
  JsonFileWorkspaceRepository,
  type WorkspaceIpcController
} from '../features/workspaces';
import { resolveBentoPaths, resolveBrowserProfileRoot, resolveEnvOrConfigFile, resolveWorktreesRoot } from './bentoPaths';
import { buildAgents } from './buildAgents';
import { type BrowserPreviewWiring } from './buildBrowserPreview';
import { buildClaudeAccounts } from './buildClaudeAccounts';
import { buildClaudeTerminal } from './buildClaudeTerminal';
import { buildProjectSkills } from './buildProjectSkills';
import { type CommandMirrorIpcController } from '../features/command-mirror';
import { buildChangedFileBaseIpc, buildChangedFilesFeed, buildCodeReview } from './buildCodeReview';
import { LateTabsGateway } from './buildTabHandoff';
import { buildTaskTabs, type TaskTabsIpc } from './buildTaskTabs';
import { buildWorkspaces } from './buildWorkspaces';
import { systemGit, systemSharedFiles, systemWorktreeRemover } from './systemGit';
import { systemPrograms } from './systemPrograms';
import { createTerminalGateway } from './terminalGateway';
import { startMemorySnapshots } from './memorySnapshots';
import { startTheiaEarly, theiaBackendOf } from './buildTheiaWarmup';

export class MainContainer {
  public readonly logger: BentoDiagnosticsLogger;
  /** Registro das abas (o "Reiniciar agora" acha workspace e projeto pela aba). */
  public readonly tabs: JsonFileTaskTabRepository;
  private readonly ideMcp: IdeMcpRuntime;
  private readonly workspaceIpcController: WorkspaceIpcController;
  private readonly taskTabIpcController: TaskTabsIpc;
  private readonly claudeAccountIpcController: ClaudeAccountIpcController;
  private readonly codeReviewIpcController: CodeReviewIpcController;
  private readonly changedFiles: ChangedFilesFeed;
  private readonly chatIpcController: BentoChatIpcController;
  private readonly diagnosticsIpcController: DiagnosticsIpcController;
  private readonly agentsIpcController: AgentsIpcController;
  private readonly resourcesIpcController: ResourcesIpcController;
  private readonly commandMirrorIpc: CommandMirrorIpcController;
  private readonly browserPreview: BrowserPreviewWiring;
  private readonly toolsSettingsIpc: ToolsSettingsIpcController;
  private readonly projectSkillsIpc: ProjectSkillsIpcController;
  private readonly theiaBackend: TheiaBackendProcessManager;
  private readonly viewPool: LruWebContentsViewPool;
  private readonly claudeHibernation: ClaudeHibernation;
  private readonly terminalGateway = createTerminalGateway();
  private readonly binaryResolver = new ClaudeBinaryResolver(systemPrograms);
  private readonly sessionSnapshots: SessionSnapshots;
  private readonly tabsHandoff = new LateTabsGateway();
  private stopMemorySnapshots: (() => void) | null = null;

  public constructor() {
    const idGenerator = new CryptoIdGenerator();
    const paths = resolveBentoPaths();
    this.logger = new BentoDiagnosticsLogger(paths.logPath);
    this.diagnosticsIpcController = new DiagnosticsIpcController(this.logger);

    const workspaceRepo = new JsonFileWorkspaceRepository(paths.registryPath);

    const tmuxSocketPath = this.terminalGateway.getSocketPath();
    const taskTabRepo = new JsonFileTaskTabRepository(paths.tabsPath);
    this.tabs = taskTabRepo;
    this.theiaBackend = theiaBackendOf(paths, tmuxSocketPath);
    this.viewPool = new LruWebContentsViewPool(path.join(__dirname, '../preload/ideView.js'), (event, ms) => this.logger.timing(event, ms));

    const claudeRepo = new JsonFileClaudeAccountRepository(paths.claudeAccountsPath);
    const { claudeTerminal, ideMcp, browserPreview, toolsSettingsIpc, touchLog, tabClaims, claudeHibernation, resourcesIpc, commandMirrorIpc, tabLeftovers, sessionSnapshots } = buildClaudeTerminal({
      terminalGateway: this.terminalGateway,
      tmuxSocketPath,
      binaryResolver: this.binaryResolver,
      claudeRepo,
      taskTabRepo,
      workspaceRepo,
      viewPool: this.viewPool,
      mcpDirectory: resolveEnvOrConfigFile('BENTO_MCP_DIR', 'mcp'),
      browserProfileRoot: resolveBrowserProfileRoot(),
      toolsSettingsPath: resolveEnvOrConfigFile('BENTO_TOOLS_SETTINGS_PATH', 'tools-settings.json'),
      claudeMemoryDir: resolveEnvOrConfigFile('BENTO_CLAUDE_MEMORY_DIR', 'claude-memory'),
      logger: this.logger,
      tabs: this.tabsHandoff
    });
    this.sessionSnapshots = sessionSnapshots;
    this.browserPreview = browserPreview;
    this.toolsSettingsIpc = toolsSettingsIpc;
    this.ideMcp = ideMcp;
    this.resourcesIpcController = resourcesIpc;
    this.commandMirrorIpc = commandMirrorIpc;
    this.claudeHibernation = claudeHibernation;

    const taskTabs = buildTaskTabs({
      taskTabRepo,
      worktreeGateway: new GitCliWorktreeAdapter(resolveWorktreesRoot(), systemGit, systemWorktreeRemover, systemSharedFiles),
      terminalGateway: this.terminalGateway,
      lruPolicy: memoryAwareLruPolicy(),
      idGenerator,
      theiaBackend: this.theiaBackend,
      viewPool: this.viewPool,
      claudeTerminal,
      releaseTab: releaseTabResources(this.browserPreview.registry, tabLeftovers),
      logger: this.logger,
      workspaceRepo,
      tabsHandoff: this.tabsHandoff
    });
    this.taskTabIpcController = taskTabs.ipc;
    this.workspaceIpcController = buildWorkspaces(workspaceRepo, idGenerator, taskTabs.projectTabs);

    const claudeAccounts = this.buildAccounts(claudeRepo, idGenerator, paths);
    this.claudeAccountIpcController = claudeAccounts.ipc;
    this.codeReviewIpcController = buildCodeReview(touchLog);
    this.changedFiles = buildChangedFilesFeed({ taskTabRepo, tabClaims, viewPool: this.viewPool });
    this.chatIpcController = new BentoChatIpcController(claudeAccounts.runtime, this.logger);
    this.projectSkillsIpc = buildProjectSkills(taskTabRepo, workspaceRepo);
    this.agentsIpcController = buildAgents({ workspaceRepo, taskTabRepo, tmuxSocketPath, viewPool: this.viewPool });
  }

  private buildAccounts(claudeRepo: JsonFileClaudeAccountRepository, idGenerator: CryptoIdGenerator, paths: ReturnType<typeof resolveBentoPaths>) {
    return buildClaudeAccounts({
      claudeRepo,
      binaryResolver: this.binaryResolver,
      idGenerator,
      logger: this.logger,
      vaultPath: paths.vaultPath,
      claudeProfilesRoot: paths.claudeProfilesRoot
    });
  }

  public registerIpcHandlers(): void {
    this.workspaceIpcController.register();
    this.taskTabIpcController.register();
    this.claudeAccountIpcController.register();
    this.codeReviewIpcController.register();
    buildChangedFileBaseIpc(this.changedFiles, this.viewPool).register();
    this.chatIpcController.register();
    this.diagnosticsIpcController.register();
    this.agentsIpcController.register();
    this.resourcesIpcController.register();
    this.browserPreview.ipc.register();
    this.toolsSettingsIpc.register();
    this.projectSkillsIpc.register();
    this.commandMirrorIpc.register();
  }

  public attachWindow(window: BrowserWindow): void {
    startTheiaEarly(this.theiaBackend, this.logger);
    this.viewPool.attachToWindow(window);
    this.claudeHibernation.start();
    this.changedFiles.start();
    this.stopMemorySnapshots ??= startMemorySnapshots(this.logger, this.terminalGateway, this.sessionSnapshots);
  }

  public shutdown(): void {
    // Antes de tudo: a foto das telas é o que volta se o computador desligar depois (R65).
    this.sessionSnapshots.captureSync();
    this.stopMemorySnapshots?.();
    this.stopMemorySnapshots = null;
    this.claudeHibernation.stop();
    this.changedFiles.stop();
    this.viewPool.disposeAll();
    void this.ideMcp.stop();
    this.browserPreview.registry.killAllNow();
    this.theiaBackend.stop();
  }
}

/** Views quentes em degraus pela memória disponível (MemAvailable no Linux), lida a cada troca de aba. */
function memoryAwareLruPolicy(): LruViewSlotPolicy {
  return new LruViewSlotPolicy(DEFAULT_MAX_ACTIVE_VIEWS, () => viewLimitForAvailableMemory(os.freemem()));
}

/** Aba fechada: o navegador dela, o histórico de comandos e as cópias de arquivos de fora saem. */
function releaseTabResources(
  browsers: { remove(tabId: string): Promise<void> },
  leftovers: { remove(tabId: string): Promise<void> }
): (tabId: string) => Promise<void> {
  return async (tabId) => {
    await Promise.all([browsers.remove(tabId), leftovers.remove(tabId).catch(() => undefined)]);
  };
}
