import { randomBytes } from 'node:crypto';
import { AddFlowToBoardUseCase, EraseFromBoardUseCase, ReadBoardDigestUseCase, type TaskTabRepository, type WorkspaceRepository } from '@bento/core-domain';
import { JsonFileAgentBoardRepository } from '../features/agents';
import { type RecordingsGateway } from '../features/ide-mcp';
import { FfmpegGifAdapter, FfmpegVideoProbeAdapter, type VideoFacts } from '../features/recordings';
import { AGENTS_IPC_CHANNELS } from '../../shared/contracts/agents-ipc';
import { resolveEnvOrConfigFile } from './bentoPaths';
import { buildReminders } from './buildReminders';
import { findSystemFfmpeg } from './systemBrowser';

export interface RecordingsWiringDeps {
  readonly taskTabRepo: TaskTabRepository;
  readonly workspaceRepo: WorkspaceRepository;
  /** Manda o fluxo novo para a janela (o Quadro aberto junta sem recarregar). */
  readonly sendToHost: (channel: string, payload: unknown) => void;
}

/** Ferramentas de gravação do MCP do IDE: vídeo conferido → GIF e fluxo desenhado no Quadro do workspace. */
export function buildRecordings(deps: RecordingsWiringDeps): RecordingsGateway & { inspectVideo(video: string): Promise<VideoFacts> } {
  const gif = new FfmpegGifAdapter(findSystemFfmpeg);
  const videoProbe = new FfmpegVideoProbeAdapter(findSystemFfmpeg);
  // Mesmo arquivo do quadro que a Central de Agentes abre (`buildAgents`).
  const boards = new JsonFileAgentBoardRepository(resolveEnvOrConfigFile('BENTO_AGENT_BOARDS_DIR', 'agent-boards'));
  const digest = new ReadBoardDigestUseCase({ workspaces: deps.workspaceRepo, boards, tabs: deps.taskTabRepo });
  const notifier: ConstructorParameters<typeof AddFlowToBoardUseCase>[0]['notifier'] = {
    flowAdded: (workspaceId, patch) => deps.sendToHost(AGENTS_IPC_CHANNELS.FLOW_ADDED, { workspaceId, ...patch })
  };
  const erase = new EraseFromBoardUseCase({ tabs: deps.taskTabRepo, boards, notifier });
  const addFlow = new AddFlowToBoardUseCase({
    tabs: deps.taskTabRepo,
    boards,
    notifier,
    newId: () => randomBytes(12).toString('base64url')
  });
  const reminders = buildReminders({ workspaceRepo: deps.workspaceRepo, taskTabRepo: deps.taskTabRepo, sendToHost: deps.sendToHost });
  return {
    reminders: {
      list: (tabId) => reminders.list({ tabId }),
      add: (tabId, input) => reminders.add({ tabId }, input),
      update: (tabId, id, patch) => reminders.update({ tabId }, id, patch),
      remove: (tabId, id) => reminders.remove({ tabId }, id)
    },
    toGif: (video, output, options) => gif.fromVideo(video, output, options),
    inspectVideo: (video) => videoProbe.inspect(video),
    addFlow: (tabId, diagram) => addFlow.execute(tabId, diagram),
    eraseBoard: (tabId, request) => erase.execute(tabId, request),
    readBoard: (tabId, filter) => digest.forTab(tabId, filter)
  };
}
