import { ipcMain } from 'electron';
import { z } from 'zod';
import { type GetAppUpdateStatusUseCase, type RestartForUpdateUseCase, type TakeRestartPlaceUseCase } from '@bento/core-domain';
import { respond } from '../../../shared/ipcRespond';
import { APP_UPDATE_IPC_CHANNELS } from '../../../../shared/contracts/app-update-ipc';

const restartSchema = z.object({ tabId: z.string().min(1).max(128).nullable() }).strict();

export interface AppUpdateUseCases {
  readonly status: GetAppUpdateStatusUseCase;
  readonly restart: RestartForUpdateUseCase;
  readonly takePlace: TakeRestartPlaceUseCase;
}

/** Chip "Bento atualizado · Reiniciar": a tela manda só o id da aba; o main acha workspace e projeto. */
export class AppUpdateIpcController {
  public constructor(private readonly useCases: AppUpdateUseCases) {}

  public register(): void {
    const { status, restart, takePlace } = this.useCases;
    ipcMain.handle(APP_UPDATE_IPC_CHANNELS.STATUS, () => respond(async () => status.execute(), 'Erro ao ler a versão do Bento.'));
    ipcMain.handle(APP_UPDATE_IPC_CHANNELS.RESTART, (_event, payload: unknown) =>
      respond(() => restart.execute(restartSchema.parse(payload).tabId), 'Erro ao reiniciar o Bento.')
    );
    ipcMain.handle(APP_UPDATE_IPC_CHANNELS.TAKE_RESTART_PLACE, () =>
      respond(() => takePlace.execute(), 'Erro ao ler onde você estava.')
    );
  }
}
