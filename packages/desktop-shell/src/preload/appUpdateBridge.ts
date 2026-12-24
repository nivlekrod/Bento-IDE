import { ipcRenderer } from 'electron';
import { type AppUpdateStatusDto } from '@bento/core-domain';
import { APP_UPDATE_IPC_CHANNELS, type AppUpdateBridgeApi } from '../shared/contracts/app-update-ipc';

type Subscribe = <T>(channel: string, listener: (payload: T) => void) => () => void;

/** `window.bentoApi.appUpdate`: versão do Bento, "Reiniciar agora" (só o id da aba vai ao main) e a volta. */
export function appUpdateBridge(subscribe: Subscribe): AppUpdateBridgeApi {
  return {
    status: () => ipcRenderer.invoke(APP_UPDATE_IPC_CHANNELS.STATUS),
    restart: (tabId) => ipcRenderer.invoke(APP_UPDATE_IPC_CHANNELS.RESTART, { tabId }),
    takeRestartPlace: () => ipcRenderer.invoke(APP_UPDATE_IPC_CHANNELS.TAKE_RESTART_PLACE),
    onReady: (listener) => subscribe<AppUpdateStatusDto>(APP_UPDATE_IPC_CHANNELS.READY, listener)
  };
}
