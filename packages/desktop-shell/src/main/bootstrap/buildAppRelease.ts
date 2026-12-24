import os from 'node:os';
import { app, BrowserWindow, dialog } from 'electron';
import { autoUpdater, type BaseUpdater } from 'electron-updater';
import {
  DesktopEntryAdapter,
  describeMissingTools,
  ExternalToolsCheckAdapter,
  GithubReleaseUpdateAdapter
} from '../features/app-release';
import { ClaudeBinaryResolver } from '../features/claude-accounts';
import { type BentoDiagnosticsLogger } from '../features/diagnostics';
import { JsonFileToolsSettingsRepository } from '../features/tools-settings';
import { APP_UPDATE_IPC_CHANNELS } from '../../shared/contracts/app-update-ipc';
import { resolveEnvOrConfigFile } from './bentoPaths';
import { findSystemChromium } from './systemBrowser';
import { systemPrograms } from './systemPrograms';
import { systemSessions } from './systemSessions';

export interface AppRelease {
  /** Começa a procurar atualização e avisa se falta algum programa na máquina. */
  readonly start: () => void;
  /** Instala a versão já baixada; chamar antes de `app.exit`. */
  readonly installPending: () => void;
  /** Versão já baixada que entra ao reiniciar; null = em dia. */
  readonly pendingVersion: () => string | null;
  /** AppImage novo quando a instalação mudou o nome do arquivo (o app reabre por ele). */
  readonly installedPath: () => string | null;
}

/** Chip "Bento atualizado · Reiniciar" em toda janela aberta. */
function announceToWindows(version: string): void {
  const status = { running: app.getVersion(), pending: version };
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(APP_UPDATE_IPC_CHANNELS.READY, status);
  }
}

function buildUpdater(logger: BentoDiagnosticsLogger): GithubReleaseUpdateAdapter {
  // O log do electron-updater iria para o console; erro relevante vai para o log do Bento.
  autoUpdater.logger = null;
  const logError = (message: string): void =>
    logger.error({ scope: 'app-release', event: 'update.failed', message });
  autoUpdater.on('error', (error) => logError(error.message));
  const settings = new JsonFileToolsSettingsRepository(resolveEnvOrConfigFile('BENTO_TOOLS_SETTINGS_PATH', 'tools-settings.json'));
  return new GithubReleaseUpdateAdapter({
    // No Linux todo updater (AppImage, deb, rpm) estende BaseUpdater, que tem o `install` síncrono.
    updater: autoUpdater as BaseUpdater,
    onDownloaded: (listener) => autoUpdater.on('update-downloaded', (info) => listener(info.version)),
    announce: announceToWindows,
    logError,
    hotRelease: async () => (await settings.read()).hotRelease
  });
}

async function warnMissingTools(): Promise<void> {
  const checker = new ExternalToolsCheckAdapter({
    installClaude: process.platform === 'win32' ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash',
    hasTerminals: systemSessions.isInstalled,
    findClaude: () => new ClaudeBinaryResolver(systemPrograms).findClaudeBinary(),
    findChromium: findSystemChromium
  });
  const missing = await checker.findMissing();
  if (missing.length > 0) {
    await dialog.showMessageBox({
      type: 'warning',
      title: 'Bento IDE',
      message: 'Faltam programas para o Bento funcionar inteiro',
      detail: `Instale e reabra o Bento:\n\n${describeMissingTools(missing)}`
    });
  }
}

/** No AppImage, põe o Bento na busca de apps (o `.desktop` aponta para o AppImage em uso). */
async function syncDesktopEntry(): Promise<void> {
  const appImage = process.env['APPIMAGE'];
  const appDir = process.env['APPDIR'];
  if (appImage && appDir) {
    await new DesktopEntryAdapter({ appImage, appDir, homeDir: os.homedir() }).sync();
  }
}

/** Atualização pelo GitHub Releases, entrada no menu de apps e aviso de dependências de fora. */
export function buildAppRelease(logger: BentoDiagnosticsLogger): AppRelease {
  const updater = buildUpdater(logger);
  let installedPath: string | null = null;
  autoUpdater.on('appimage-filename-updated', (newPath) => {
    installedPath = newPath;
  });
  return {
    start: () => {
      updater.start();
      void syncDesktopEntry().catch((error: unknown) =>
        logger.error({ scope: 'app-release', event: 'desktop_entry.failed', message: String(error) })
      );
      void warnMissingTools().catch((error: unknown) =>
        logger.error({ scope: 'app-release', event: 'tools_check.failed', message: String(error) })
      );
    },
    installPending: () => updater.installPending(),
    pendingVersion: () => updater.pendingVersion(),
    installedPath: () => installedPath
  };
}
