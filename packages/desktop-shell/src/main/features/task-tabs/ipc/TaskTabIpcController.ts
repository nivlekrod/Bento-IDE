import fs from 'node:fs';
import { detectAutomaticShares } from '../infrastructure/SharedPathsLinker';
import {
  type CloseTaskTabUseCase,
  type ListProjectTabsUseCase,
  type LruTouchDecision,
  type OpenTaskTabUseCase,
  type RenameTaskTabUseCase,
  type RenameTaskUseCase,
  type SwitchActiveTabUseCase,
  type UnlinkSharedPathsUseCase
} from '@bento/core-domain';
import { TASK_TAB_IPC_CHANNELS } from '../../../../shared/contracts/task-tabs-ipc';
import { type IpcResponse } from '../../../../shared/contracts/workspaces-ipc';
import { type BentoDiagnosticsLogger } from '../../diagnostics';
import { type ClaudeTerminalLauncher } from '../infrastructure/ClaudeTerminalLauncher';
import { type LruWebContentsViewPool } from '../infrastructure/LruWebContentsViewPool';
import { type TheiaBackendProcessManager } from '../infrastructure/TheiaBackendProcessManager';
import { fromDomainResult, registerIpcHandler } from '../../../shared/ipcRespond';
import {
  automaticSharesSchema,
  claudeTerminalSchema,
  closeSchema,
  listSchema,
  openFileSchema,
  openSchema,
  toOpenTaskTabInput,
  renameSchema,
  rightInsetSchema,
  runCommandSchema,
  switchSchema,
  unlinkSchema
} from '../taskTabIpcSchemas';
import { loggerTimingSink, startTimer, type TimingSink } from '../../../shared/timing';

const UNEXPECTED_MESSAGE = 'Erro inesperado ao gerenciar abas.';

export interface TaskTabIpcControllerDeps {
  readonly listProjectTabs: ListProjectTabsUseCase;
  readonly openTaskTab: OpenTaskTabUseCase;
  readonly switchActiveTab: SwitchActiveTabUseCase;
  readonly closeTaskTab: CloseTaskTabUseCase;
  readonly renameTaskTab: RenameTaskTabUseCase;
  /** Com `branches`: a aba e a branch dela em todos os repositórios, juntos. */
  readonly renameTask: RenameTaskUseCase;
  readonly unlinkSharedPaths: UnlinkSharedPathsUseCase;
  readonly theiaBackend: TheiaBackendProcessManager;
  readonly viewPool: LruWebContentsViewPool;
  readonly claudeTerminal: ClaudeTerminalLauncher;
  /** Libera recursos ligados à aba (ex.: navegador headless). */
  readonly releaseTab?: (tabId: string) => Promise<void>;
  readonly logger?: Pick<BentoDiagnosticsLogger, 'warn' | 'error'> & Partial<Pick<BentoDiagnosticsLogger, 'timing'>>;
}

export class TaskTabIpcController {
  public constructor(private readonly deps: TaskTabIpcControllerDeps) {}

  public register(): void {
    this.registerLifecycleHandlers();
    this.registerSharedPathsAndRenameHandlers();
    this.registerViewHandlers();
    this.registerTerminalAndFileHandlers();
  }

  private registerLifecycleHandlers(): void {
    this.registerHandler(TASK_TAB_IPC_CHANNELS.LIST, async (payload) => {
      const parsed = listSchema.parse(payload);
      const tabs = await this.deps.listProjectTabs.execute(parsed.projectId);
      return { ok: true, data: tabs };
    });

    this.registerHandler(TASK_TAB_IPC_CHANNELS.OPEN, async (payload) => {
      const done = startTimer(this.timing, 'tab.open');
      const result = await this.deps.openTaskTab.execute(toOpenTaskTabInput(openSchema.parse(payload)));
      if (result.ok) {
        await this.activateTabView(
          result.value.activeTab.id,
          result.value.activeTab.workspaceDirectory,
          result.value.lru
        );
        done();
      }
      return fromDomainResult(result);
    });

    this.registerHandler(TASK_TAB_IPC_CHANNELS.SWITCH, async (payload) => {
      const done = startTimer(this.timing, 'tab.switch');
      const result = await this.deps.switchActiveTab.execute(switchSchema.parse(payload));
      if (result.ok) {
        await this.activateTabView(result.value.activeTab.id, result.value.activeTab.workspaceDirectory, result.value.lru);
        done();
      }
      return fromDomainResult(result);
    });

    this.registerHandler(TASK_TAB_IPC_CHANNELS.CLOSE, async (payload) =>
      this.closeTab(closeSchema.parse(payload))
    );
  }

  private registerSharedPathsAndRenameHandlers(): void {
    this.registerHandler(TASK_TAB_IPC_CHANNELS.UNLINK_SHARED_PATHS, async (payload) => {
      const parsed = unlinkSchema.parse(payload);
      return { ok: true, data: await this.deps.unlinkSharedPaths.execute(parsed) };
    });

    this.registerHandler(TASK_TAB_IPC_CHANNELS.LIST_AUTOMATIC_SHARES, async (payload) => {
      const { projectRootPath } = automaticSharesSchema.parse(payload);
      return { ok: true, data: await detectAutomaticShares(projectRootPath) };
    });

    this.registerHandler(TASK_TAB_IPC_CHANNELS.RENAME, async (payload) => {
      const { branches, ...parsed } = renameSchema.parse(payload);
      return fromDomainResult(await (branches === true ? this.deps.renameTask : this.deps.renameTaskTab).execute(parsed));
    });

  }

  private registerViewHandlers(): void {
    this.registerHandler(TASK_TAB_IPC_CHANNELS.HIDE_VIEWS, async () => {
      this.deps.viewPool.hideAll();
      return { ok: true, data: undefined };
    });

    this.registerHandler(TASK_TAB_IPC_CHANNELS.CAPTURE_VIEW, async () => {
      return { ok: true, data: await this.deps.viewPool.captureActive() };
    });

    this.registerHandler(TASK_TAB_IPC_CHANNELS.SET_RIGHT_INSET, async (payload) => {
      const parsed = rightInsetSchema.parse(payload);
      this.deps.viewPool.setRightInset(parsed.widthPx);
      return { ok: true, data: undefined };
    });

    this.registerHandler(TASK_TAB_IPC_CHANNELS.TOGGLE_TERMINAL, async () => {
      await this.deps.viewPool.toggleTerminal();
      return { ok: true, data: undefined };
    });

    this.registerHandler(TASK_TAB_IPC_CHANNELS.OPEN_BROWSER, async () => {
      await this.deps.viewPool.openBrowserTab();
      return { ok: true, data: undefined };
    });

  }

  private registerTerminalAndFileHandlers(): void {
    this.registerHandler(TASK_TAB_IPC_CHANNELS.SET_CLAUDE_TERMINAL, async (payload) => {
      const parsed = claudeTerminalSchema.parse(payload);
      if (!parsed.visible) {
        await this.deps.viewPool.setClaudeTerminal({ tabId: parsed.tab.tabId, visible: false, widthPx: parsed.widthPx });
        return { ok: true, data: { accountLabel: null, browserOutdated: false, claudeOutdated: null, toolsOutdated: null } };
      }
      const restart = parsed.restart === true;
      const launch = await this.deps.claudeTerminal.prepare(parsed.tab, restart, parsed.resume === true);
      await this.deps.viewPool.setClaudeTerminal({ tabId: parsed.tab.tabId, visible: true, widthPx: parsed.widthPx, launch, restart });
      return { ok: true, data: { accountLabel: launch.accountLabel, browserOutdated: launch.browserOutdated, claudeOutdated: launch.claudeOutdated, toolsOutdated: launch.toolsOutdated } };
    });

    this.registerHandler(TASK_TAB_IPC_CHANNELS.OPEN_FILE_IN_EDITOR, async (payload) => {
      const parsed = openFileSchema.parse(payload);
      await this.deps.viewPool.openFileInEditor(parsed.workspaceDirectory, parsed.reference);
      return { ok: true, data: undefined };
    });

    this.registerHandler(TASK_TAB_IPC_CHANNELS.RUN_COMMAND_IN_TERMINAL, async (payload) => {
      const parsed = runCommandSchema.parse(payload);
      await this.deps.viewPool.typeCommandInTerminal(parsed.command, parsed.execute === true);
      return { ok: true, data: undefined };
    });
  }

  private async closeTab(parsed: { tabId: string; force?: boolean | undefined }) {
    const closeInput = {
      tabId: parsed.tabId,
      ...(parsed.force !== undefined ? { force: parsed.force } : {})
    };
    const result = await this.deps.closeTaskTab.execute(closeInput);
    if (result.ok) {
      this.deps.viewPool.remove(parsed.tabId);
      void this.deps.releaseTab?.(parsed.tabId);
      const nextTab = result.value.remainingTabs.find(
        (tab) => tab.id === result.value.nextActiveTabId
      );
      if (nextTab) {
        await this.activateTabView(nextTab.id, nextTab.workspaceDirectory, {
          activeTabId: nextTab.id,
          mountedTabIds: result.value.mountedTabIds,
          evictedTabId: null
        });
      }
    }
    return fromDomainResult(result);
  }

  private async activateTabView(
    tabId: string,
    workspaceDirectory: string,
    lru: LruTouchDecision
  ): Promise<void> {
    if (!fs.existsSync(workspaceDirectory)) {
      this.deps.logger?.warn({
        scope: 'task-tabs-ipc',
        event: 'tab.workspace_dir_missing',
        message: `Pasta vinculada não encontrada no disco: "${workspaceDirectory}".`,
        details: { tabId, workspaceDirectory }
      });
    }
    const backendReady = startTimer(this.timing, 'theia.backend_ready');
    const baseUrl = await this.deps.theiaBackend.ensureStarted();
    // Só conta quando o backend subiu agora (já de pé, a espera é ~0).
    backendReady();
    const tabUrl = this.deps.theiaBackend.buildTabUrl(baseUrl, workspaceDirectory);
    this.deps.viewPool.activate(tabId, tabUrl, lru);
  }

  /** Tempos no log de diagnóstico; espera < 20 ms (backend já de pé) não vira marca. */
  private get timing(): TimingSink {
    return loggerTimingSink(this.deps.logger, { 'theia.backend_ready': 20 });
  }

  private registerHandler<T>(channel: string, handler: (payload: unknown) => Promise<IpcResponse<T>>): void {
    registerIpcHandler(channel, handler, {
      fallbackMessage: UNEXPECTED_MESSAGE,
      onError: (message, error) => this.deps.logger?.error({ scope: 'task-tabs-ipc', event: channel, message, error })
    });
  }
}
