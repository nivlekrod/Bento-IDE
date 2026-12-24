import { type AppUpdateStatusDto, type RestartPlaceDto } from '@bento/core-domain';
import { type IpcResponse } from './ipc-response';

export const APP_UPDATE_IPC_CHANNELS = {
  STATUS: 'bento:app-update:status',
  RESTART: 'bento:app-update:restart',
  TAKE_RESTART_PLACE: 'bento:app-update:take-restart-place',
  /** main → janela: versão nova baixada e pronta. */
  READY: 'bento:app-update:ready'
} as const;

/** Aviso "Bento atualizado · Reiniciar" e a volta ao mesmo lugar depois do reinício (R75). */
export interface AppUpdateBridgeApi {
  status(): Promise<IpcResponse<AppUpdateStatusDto>>;
  /** Guarda o lugar (pela aba; null = tela de Workspaces) e reinicia na versão nova. */
  restart(tabId: string | null): Promise<IpcResponse<void>>;
  /** Uma vez, na abertura: onde a pessoa estava antes do "Reiniciar agora". */
  takeRestartPlace(): Promise<IpcResponse<RestartPlaceDto | null>>;
  onReady(listener: (status: AppUpdateStatusDto) => void): () => void;
}
