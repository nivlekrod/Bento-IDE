import { ipcRenderer } from 'electron';
import { AGENTS_IPC_CHANNELS, type AgentsBridgeApi, type BoardFlowAddedDto } from '../shared/contracts/agents-ipc';
import { remindersBridge } from './remindersBridge';

type Subscribe = <T>(channel: string, listener: (payload: T) => void) => () => void;

/** `window.bentoApi.agents`: Central de Agentes (lista, memória por aba) e o quadro de cada workspace. */
export function agentsBridge(subscribe: Subscribe): AgentsBridgeApi {
  return {
    list: () => ipcRenderer.invoke(AGENTS_IPC_CHANNELS.LIST),
    memory: () => ipcRenderer.invoke(AGENTS_IPC_CHANNELS.MEMORY),
    loadBoard: (workspaceId) => ipcRenderer.invoke(AGENTS_IPC_CHANNELS.LOAD_BOARD, { workspaceId }),
    saveBoard: (workspaceId, scene) => ipcRenderer.invoke(AGENTS_IPC_CHANNELS.SAVE_BOARD, { workspaceId, scene }),
    boardDigest: (workspaceId, filter) => ipcRenderer.invoke(AGENTS_IPC_CHANNELS.BOARD_DIGEST, filter ? { workspaceId, filter } : { workspaceId }),
    onFlowAdded: (listener) => subscribe<BoardFlowAddedDto>(AGENTS_IPC_CHANNELS.FLOW_ADDED, listener),
    reminders: remindersBridge(subscribe)
  };
}
