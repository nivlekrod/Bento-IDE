import { ipcRenderer } from 'electron';
import { REMINDERS_IPC_CHANNELS, type RemindersBridgeApi, type RemindersChangedDto } from '../shared/contracts/reminders-ipc';

type Subscribe = <T>(channel: string, listener: (payload: T) => void) => () => void;

/** `window.bentoApi.agents.reminders`: lembretes do workspace e o aviso quando mudam (R79). */
export function remindersBridge(subscribe: Subscribe): RemindersBridgeApi {
  return {
    list: (workspaceId) => ipcRenderer.invoke(REMINDERS_IPC_CHANNELS.LIST, { workspaceId }),
    add: (workspaceId, input) => ipcRenderer.invoke(REMINDERS_IPC_CHANNELS.ADD, { workspaceId, ...input }),
    update: (workspaceId, id, edit) => ipcRenderer.invoke(REMINDERS_IPC_CHANNELS.UPDATE, { workspaceId, id, ...edit }),
    remove: (workspaceId, id) => ipcRenderer.invoke(REMINDERS_IPC_CHANNELS.REMOVE, { workspaceId, id }),
    onChanged: (listener) => subscribe<RemindersChangedDto>(REMINDERS_IPC_CHANNELS.CHANGED, listener)
  };
}
