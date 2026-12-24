import { randomBytes } from 'node:crypto';
import { ManageWorkspaceRemindersUseCase, type TaskTabRepository, type WorkspaceRepository } from '@bento/core-domain';
import { JsonFileAgentBoardRepository } from '../features/agents';
import { AGENTS_IPC_CHANNELS } from '../../shared/contracts/agents-ipc';
import { REMINDERS_IPC_CHANNELS } from '../../shared/contracts/reminders-ipc';
import { resolveEnvOrConfigFile } from './bentoPaths';

export interface RemindersWiringDeps {
  readonly workspaceRepo: WorkspaceRepository;
  readonly taskTabRepo: TaskTabRepository;
  readonly sendToHost: (channel: string, payload: unknown) => void;
}

const shared = new WeakMap<WorkspaceRepository, ManageWorkspaceRemindersUseCase>();

/**
 * Lembretes do workspace (R79): uma instância só para o ícone (IPC) e o MCP, para a fila por
 * workspace valer para os dois. Mesmo arquivo do Quadro que a Central abre (`buildAgents`).
 */
export function buildReminders(deps: RemindersWiringDeps): ManageWorkspaceRemindersUseCase {
  const existing = shared.get(deps.workspaceRepo);
  if (existing) {
    return existing;
  }
  const reminders = new ManageWorkspaceRemindersUseCase({
    workspaces: deps.workspaceRepo,
    tabs: deps.taskTabRepo,
    boards: new JsonFileAgentBoardRepository(resolveEnvOrConfigFile('BENTO_AGENT_BOARDS_DIR', 'agent-boards')),
    notifier: {
      flowAdded: (workspaceId, patch) => deps.sendToHost(AGENTS_IPC_CHANNELS.FLOW_ADDED, { workspaceId, ...patch }),
      remindersChanged: (workspaceId, list) => deps.sendToHost(REMINDERS_IPC_CHANNELS.CHANGED, { workspaceId, reminders: list })
    },
    newId: () => randomBytes(9).toString('base64url')
  });
  shared.set(deps.workspaceRepo, reminders);
  return reminders;
}
