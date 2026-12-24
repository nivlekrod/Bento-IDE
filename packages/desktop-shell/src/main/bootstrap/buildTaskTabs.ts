import {
  CloseTaskTabUseCase,
  type IdGenerator,
  ListProjectTabsUseCase,
  type LruViewSlotPolicy,
  OpenTaskTabUseCase,
  ReapOrphanEnvironmentsUseCase,
  ReapOrphanSessionsUseCase,
  ReleaseProjectTabsUseCase,
  RenameTaskTabUseCase,
  RenameTaskUseCase,
  SwitchActiveTabUseCase,
  type TaskTabRepository,
  type TeardownRunner,
  type TerminalSessionGateway,
  UnlinkSharedPathsUseCase,
  type WorkspaceRepository,
  type WorktreeGateway
} from '@bento/core-domain';
import { buildTabHandoff, type LateTabsGateway } from './buildTabHandoff';
import { TmuxTabSessionStateAdapter } from '../features/agents';
import { type BentoDiagnosticsLogger } from '../features/diagnostics';
import { buildViewPreload } from './buildTheiaWarmup';
import { systemGit, systemSharedFiles } from './systemGit';
import {
  ClaudePanelWidthIpcController,
  GitCliBranchRenameAdapter,
  GitCliEnvironmentAdapter,
  GitExistingWorktreeFinder,
  GitTabWorktreeAdapter,
  resolveDefaultTmuxSocketPath,
  type ClaudeTerminalLauncher,
  type LruWebContentsViewPool,
  TaskTabIpcController,
  type TheiaBackendProcessManager
} from '../features/task-tabs';

export interface TaskTabsWiringDeps {
  readonly taskTabRepo: TaskTabRepository;
  readonly worktreeGateway: WorktreeGateway;
  readonly terminalGateway: TerminalSessionGateway;
  readonly lruPolicy: LruViewSlotPolicy;
  readonly idGenerator: IdGenerator;
  readonly theiaBackend: TheiaBackendProcessManager;
  readonly viewPool: LruWebContentsViewPool;
  readonly claudeTerminal: ClaudeTerminalLauncher;
  readonly releaseTab: (tabId: string) => Promise<void>;
  readonly logger: BentoDiagnosticsLogger;
  readonly workspaceRepo: WorkspaceRepository;
  /** `create_worktree`/`open_tab` do MCP do IDE, ligados aqui (o MCP nasce antes). */
  readonly tabsHandoff: LateTabsGateway;
}

/** Fecha as abas de projetos que vão sair do workspace (worktree, branch, tmux e view). */
export interface ProjectTabsReleaser {
  release(projectIds: ReadonlyArray<string>): ReturnType<ReleaseProjectTabsUseCase['execute']>;
}

/** Handlers de IPC das abas (inclui o aviso de largura do painel do Claude vindo das views). */
export interface TaskTabsIpc {
  register(): void;
}

export interface TaskTabsWiring {
  readonly ipc: TaskTabsIpc;
  readonly projectTabs: ProjectTabsReleaser;
}

/** Abas de tarefa: casos de uso, pool de views, backend do Theia e terminal do Claude. */
export function buildTaskTabs(deps: TaskTabsWiringDeps): TaskTabsWiring {
  const { taskTabRepo, worktreeGateway, terminalGateway, lruPolicy } = deps;
  reapOrphanSessions(deps);
  const environment = new GitCliEnvironmentAdapter(worktreeGateway, systemGit, systemSharedFiles);
  reapOrphanEnvironments(deps, environment);
  const worktreeSetup = new GitTabWorktreeAdapter(worktreeGateway, environment, systemGit, systemSharedFiles);
  const gateways = { worktree: worktreeGateway, terminal: terminalGateway, environment, existingWorktrees: new GitExistingWorktreeFinder(systemGit), worktreeSetup };
  const openTaskTab = new OpenTaskTabUseCase(taskTabRepo, gateways, lruPolicy, deps.idGenerator);
  deps.tabsHandoff.bind(
    buildTabHandoff({
      ...deps,
      environment,
      openTaskTab,
      sendToHost: (channel, payload) => deps.viewPool.sendToHost(channel, payload),
      tabSessions: new TmuxTabSessionStateAdapter(resolveDefaultTmuxSocketPath()),
      visibleTabId: () => deps.viewPool.activeTab
    })
  );
  const closeTaskTab = new CloseTaskTabUseCase(taskTabRepo, gateways, lruPolicy, teardownInBackground(deps));
  const releaseUseCase = new ReleaseProjectTabsUseCase(taskTabRepo, worktreeGateway, closeTaskTab);
  const projectTabs: ProjectTabsReleaser = {
    release: async (projectIds) => {
      const result = await releaseUseCase.execute(projectIds);
      for (const tabId of result.ok ? result.value : []) {
        deps.viewPool.remove(tabId);
        void deps.releaseTab(tabId);
      }
      return result;
    }
  };
  const tabsIpc = new TaskTabIpcController({
    listProjectTabs: new ListProjectTabsUseCase(taskTabRepo),
    openTaskTab,
    switchActiveTab: new SwitchActiveTabUseCase(taskTabRepo, terminalGateway, lruPolicy),
    closeTaskTab,
    renameTaskTab: new RenameTaskTabUseCase(taskTabRepo),
    renameTask: new RenameTaskUseCase(taskTabRepo, new GitCliBranchRenameAdapter(systemGit)),
    unlinkSharedPaths: new UnlinkSharedPathsUseCase(taskTabRepo, worktreeGateway),
    theiaBackend: deps.theiaBackend,
    viewPool: deps.viewPool,
    claudeTerminal: deps.claudeTerminal,
    releaseTab: deps.releaseTab,
    logger: deps.logger
  });
  const panelWidth = new ClaudePanelWidthIpcController({
    tabIdForWebContents: (id) => deps.viewPool.tabIdForWebContents(id),
    sendToHost: (channel, payload) => deps.viewPool.sendToHost(channel, payload)
  });
  const preloadIpc = buildViewPreload(deps);
  const ipc: TaskTabsIpc = {
    register: () => {
      tabsIpc.register();
      panelWidth.register();
      preloadIpc.register();
    }
  };
  return { ipc, projectTabs };
}

/**
 * O X fecha na hora: tmux e `git worktree remove` rodam depois. Se falhar, a worktree fica sem aba
 * (sai pela tela Recursos ou na limpeza de órfãos da próxima abertura).
 */
function teardownInBackground(deps: TaskTabsWiringDeps): TeardownRunner {
  return (teardown) => {
    teardown().catch((error: unknown) => {
      deps.logger.error({ scope: 'task-tabs', event: 'tab.teardown_failed', message: 'Falha ao limpar a aba fechada', error });
    });
  };
}

/** Na abertura: apaga ambientes da pasta mãe que ficaram sem aba (o app caiu no meio da criação). */
function reapOrphanEnvironments(deps: TaskTabsWiringDeps, environment: GitCliEnvironmentAdapter): void {
  new ReapOrphanEnvironmentsUseCase(deps.taskTabRepo, environment)
    .execute()
    .then((dirs) => {
      if (dirs.length > 0) {
        deps.logger.warn({ scope: 'task-tabs', event: 'environment.orphans_reaped', message: `Ambientes órfãos apagados: ${dirs.length}` });
      }
    })
    .catch((error: unknown) => {
      deps.logger.error({ scope: 'task-tabs', event: 'environment.orphans_reap_failed', message: 'Falha ao limpar ambientes órfãos', error });
    });
}

/** Na abertura: encerra sessões tmux de abas que não existem mais (sem nomes de conversa no log). */
function reapOrphanSessions(deps: TaskTabsWiringDeps): void {
  new ReapOrphanSessionsUseCase(deps.taskTabRepo, deps.terminalGateway)
    .execute()
    .then((names) => {
      if (names.length > 0) {
        deps.logger.warn({ scope: 'task-tabs', event: 'tmux.orphans_reaped', message: `Sessões órfãs encerradas: ${names.length}` });
      }
    })
    .catch((error: unknown) => {
      deps.logger.error({ scope: 'task-tabs', event: 'tmux.orphans_reap_failed', message: 'Falha ao limpar sessões órfãs', error });
    });
}
