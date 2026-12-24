import {
  CreateTabWorktreeUseCase,
  type EnvironmentGateway,
  ListOpenTabsUseCase,
  type OpenTaskTabUseCase,
  OpenTabFromSessionUseCase,
  type OpenTabsDto,
  type TabProjectLocator,
  type TabSessionStateGateway,
  type TaskTabDto,
  type TaskTabRepository,
  type WorkspaceRepository,
  type WorktreeGateway
} from '@bento/core-domain';
import { TASK_TAB_IPC_CHANNELS, type TabsChangedEvent } from '../../shared/contracts/task-tabs-ipc';
import { type BentoDiagnosticsLogger } from '../features/diagnostics';
import { type OpenedTab, type TabsGateway } from '../features/ide-mcp';
import { AUTOMATIC_CLAUDE_PATHS, type ClaudeTerminalLauncher, GitTabWorktreeAdapter } from '../features/task-tabs';
import { systemGit, systemSharedFiles } from './systemGit';

export interface TabHandoffDeps {
  readonly taskTabRepo: TaskTabRepository;
  readonly workspaceRepo: WorkspaceRepository;
  readonly worktreeGateway: WorktreeGateway;
  readonly environment: EnvironmentGateway;
  readonly openTaskTab: OpenTaskTabUseCase;
  readonly claudeTerminal: Pick<ClaudeTerminalLauncher, 'prepare'>;
  /** Avisa a barra do Bento (janela principal) que a lista de abas do projeto mudou. */
  readonly sendToHost: (channel: string, payload: TabsChangedEvent) => void;
  readonly logger?: Pick<BentoDiagnosticsLogger, 'error'>;
  /** `list_tabs`: estado das sessões do tmux numa leitura só e a aba na tela (a view ativa do pool). */
  readonly tabSessions: TabSessionStateGateway;
  readonly visibleTabId: () => string | null;
}

/** Projeto da aba pelo registro de workspaces (pasta vinculada, pastas compartilhadas, branches principais). */
export function workspaceProjectLocator(workspaceRepo: WorkspaceRepository): TabProjectLocator {
  return {
    locate: async (workspaceId, projectId) => {
      const project = (await workspaceRepo.findById(workspaceId))?.projects.find((item) => item.id === projectId);
      return project
        ? { name: project.name, rootPath: project.path.value, sharedPaths: project.sharedPaths, mainBranches: project.mainBranches }
        : null;
    }
  };
}

/**
 * `create_worktree` e `open_tab` do MCP do IDE. A aba nova nasce em segundo plano: o main sobe o
 * tmux e o Claude dela já com o pedido (sem view); quando a pessoa entrar, a view só se conecta.
 */
export function buildTabHandoff(deps: TabHandoffDeps): TabsGateway {
  const worktrees = new GitTabWorktreeAdapter(deps.worktreeGateway, deps.environment, systemGit, systemSharedFiles);
  const projects = workspaceProjectLocator(deps.workspaceRepo);
  const createWorktree = new CreateTabWorktreeUseCase(deps.taskTabRepo, worktrees, projects);
  const openTab = new OpenTabFromSessionUseCase({
    repository: deps.taskTabRepo,
    openTab: deps.openTaskTab,
    worktrees,
    projects,
    automaticSharedPaths: AUTOMATIC_CLAUDE_PATHS
  });
  const listTabs = new ListOpenTabsUseCase({
    tabs: deps.taskTabRepo,
    workspaces: deps.workspaceRepo,
    sessions: deps.tabSessions
  });
  const notify = (projectId: string) => deps.sendToHost(TASK_TAB_IPC_CHANNELS.TABS_CHANGED, { projectId });
  return {
    createWorktree: async (tabId, wish) => {
      const output = await createWorktree.execute(tabId, wish);
      notify(output.tab.projectId);
      return output.created;
    },
    openTab: async (tabId, request) => {
      const output = await openTab.execute({ sourceTabId: tabId, ...request });
      notify(output.tab.projectId);
      const claudeStarted = await startClaude(deps, output.tab, output.prompt);
      const notices = output.created?.notices;
      const opened: OpenedTab = { title: output.tab.title, directory: output.tab.workspaceDirectory, worktrees: output.created?.checkouts ?? [], claudeStarted };
      return notices && notices.length > 0 ? { ...opened, notices } : opened;
    },
    listTabs: (tabId, all) => listTabs.execute({ callerTabId: tabId, all, visibleTabId: deps.visibleTabId() })
  };
}

/** Falha ao subir o Claude não desfaz a aba: ele abre quando a pessoa entrar nela (R55). */
async function startClaude(deps: TabHandoffDeps, tab: TaskTabDto, prompt: string): Promise<boolean> {
  const ref = { tabId: tab.id, tmuxSessionName: tab.tmuxSessionName, workspaceDirectory: tab.workspaceDirectory, index: tab.index, portOffset: tab.portOffset };
  try {
    await deps.claudeTerminal.prepare(ref, false, false, prompt);
    return true;
  } catch (error: unknown) {
    deps.logger?.error({ scope: 'task-tabs', event: 'open_tab.claude_failed', message: 'Claude da aba nova não subiu', error });
    return false;
  }
}

/** O MCP nasce antes das abas: a ferramenta acha o gateway na hora da chamada. */
export class LateTabsGateway implements TabsGateway {
  private target: TabsGateway | null = null;

  public bind(target: TabsGateway): void {
    this.target = target;
  }

  public createWorktree(...args: Parameters<TabsGateway['createWorktree']>): ReturnType<TabsGateway['createWorktree']> {
    return this.ready().createWorktree(...args);
  }

  public openTab(...args: Parameters<TabsGateway['openTab']>): ReturnType<TabsGateway['openTab']> {
    return this.ready().openTab(...args);
  }

  public listTabs(tabId: string, all: boolean): Promise<OpenTabsDto> {
    const target = this.ready();
    if (!target.listTabs) {
      return Promise.reject(new Error('A lista de abas não está disponível nesta sessão.'));
    }
    return target.listTabs(tabId, all);
  }

  private ready(): TabsGateway {
    if (!this.target) {
      throw new Error('O Bento ainda está abrindo; tente de novo em instantes.');
    }
    return this.target;
  }
}
