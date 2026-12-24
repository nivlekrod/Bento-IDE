import { app, webContents } from 'electron';
import {
  ListAgentsOverviewUseCase,
  LoadAgentBoardUseCase,
  ReadBoardDigestUseCase,
  ReadTabsMemoryUseCase,
  SaveAgentBoardUseCase,
  type TaskTabRepository,
  type WorkspaceRepository
} from '@bento/core-domain';
import { AgentsIpcController, ElectronViewMemoryAdapter, JsonFileAgentBoardRepository } from '../features/agents';
import { TabMemoryAdapter } from '../features/resources';
import { type LruWebContentsViewPool } from '../features/task-tabs';
import { resolveBrowserProfileRoot, resolveEnvOrConfigFile } from './bentoPaths';
import { buildReminders } from './buildReminders';
import { systemProcessMemory, systemSessions } from './systemSessions';

export interface AgentsWiringDeps {
  readonly workspaceRepo: WorkspaceRepository;
  readonly taskTabRepo: TaskTabRepository;
  readonly viewPool: Pick<LruWebContentsViewPool, 'tabIdForWebContents' | 'sendToHost'>;
}

/** Central de Agentes: sessões do Claude CLI por workspace (estado real do tmux) e o quadro de cada workspace. */
export function buildAgents(deps: AgentsWiringDeps): AgentsIpcController {
  // Um `.excalidraw` por workspace em ~/.config/bento/agent-boards (ou BENTO_AGENT_BOARDS_DIR).
  const boards = new JsonFileAgentBoardRepository(resolveEnvOrConfigFile('BENTO_AGENT_BOARDS_DIR', 'agent-boards'));
  return new AgentsIpcController(
    new ListAgentsOverviewUseCase(
      deps.workspaceRepo,
      deps.taskTabRepo,
      systemSessions.agentProbe
    ),
    {
      load: new LoadAgentBoardUseCase(deps.workspaceRepo, boards),
      save: new SaveAgentBoardUseCase(deps.workspaceRepo, boards),
      digest: new ReadBoardDigestUseCase({ workspaces: deps.workspaceRepo, boards, tabs: deps.taskTabRepo }),
      reminders: buildReminders({ ...deps, sendToHost: (channel, payload) => deps.viewPool.sendToHost(channel, payload) })
    },
    new ReadTabsMemoryUseCase(deps.taskTabRepo, {
      // O mesmo leitor da tela Recursos: uma leitura de processos e uma de sessões para todas as abas.
      processes: new TabMemoryAdapter({ processes: systemProcessMemory, sessionPids: systemSessions.processIds, browserProfileRoot: resolveBrowserProfileRoot() }),
      views: new ElectronViewMemoryAdapter({
        views: () => viewProcesses(deps.viewPool),
        metrics: () => app.getAppMetrics().map((metric) => ({ pid: metric.pid, workingSetKb: metric.memory.workingSetSize }))
      })
    })
  );
}

/** Pid do processo de cada view do Theia que está no pool agora (aba sem view fica de fora). */
function viewProcesses(pool: Pick<LruWebContentsViewPool, 'tabIdForWebContents'>): Array<{ tabId: string; pid: number }> {
  return webContents.getAllWebContents().flatMap((contents) => {
    const tabId = contents.isDestroyed() ? null : pool.tabIdForWebContents(contents.id);
    return tabId ? [{ tabId, pid: contents.getOSProcessId() }] : [];
  });
}
