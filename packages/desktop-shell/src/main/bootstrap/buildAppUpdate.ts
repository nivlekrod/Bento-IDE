import { app, shell } from 'electron';
import {
  type AppReleaseDeps,
  GetAppUpdateStatusUseCase,
  RestartForUpdateUseCase,
  TakeRestartPlaceUseCase,
  type TaskTabRepository
} from '@bento/core-domain';
import { AppUpdateIpcController, ElectronAppRestartAdapter, JsonFileRestartPlaceRepository } from '../features/app-release';
import { resolveEnvOrConfigFile } from './bentoPaths';
import { type AppRelease } from './buildAppRelease';

const DOWNLOAD_PAGE = 'https://github.com/nivlekrod/Bento-IDE/releases/latest';

export interface AppUpdateWiringDeps {
  readonly release: AppRelease;
  /** `MainContainer.shutdown`: não mata o tmux (Claude e terminais seguem vivos). */
  readonly shutdown: () => void;
  readonly tabs: Pick<TaskTabRepository, 'findById'>;
}

/** Aviso de versão nova e "Reiniciar agora" sem perder o lugar nem as sessões (R75). */
export function buildAppUpdate(deps: AppUpdateWiringDeps): AppUpdateIpcController {
  const restartDeps: AppReleaseDeps = {
    app: new ElectronAppRestartAdapter({
      runningVersion: () => app.getVersion(),
      pendingVersion: deps.release.pendingVersion,
      ensureInstallable: deps.release.ensureInstallable,
      installPending: () => deps.release.installPending({ reopen: true }),
      shutdown: deps.shutdown,
      relaunch: (options) => app.relaunch({ ...options }),
      exit: (code) => app.exit(code),
      env: process.env,
      argv: process.argv,
      installedPath: deps.release.installedPath,
      updatesByHand: deps.release.updatesByHand,
      openDownloadPage: () => void shell.openExternal(DOWNLOAD_PAGE)
    }),
    places: new JsonFileRestartPlaceRepository(resolveEnvOrConfigFile('BENTO_RESTART_PLACE_PATH', 'restart-place.json')),
    tabs: deps.tabs
  };
  return new AppUpdateIpcController({
    status: new GetAppUpdateStatusUseCase(restartDeps),
    restart: new RestartForUpdateUseCase(restartDeps),
    takePlace: new TakeRestartPlaceUseCase(restartDeps)
  });
}
