import path from 'node:path';
import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron';
import { WINDOW_CONTROLS_IPC_CHANNELS } from '../../shared/contracts/window-controls-ipc';
import { buildAppRelease } from './buildAppRelease';
import { buildAppUpdate } from './buildAppUpdate';
import { MainContainer } from './MainContainer';

let activeMainWindow: BrowserWindow | null = null;

function registerWindowControlsIpc(): void {
  ipcMain.handle(WINDOW_CONTROLS_IPC_CHANNELS.MINIMIZE, () => {
    const win = BrowserWindow.getFocusedWindow() ?? activeMainWindow;
    win?.minimize();
  });

  ipcMain.handle(WINDOW_CONTROLS_IPC_CHANNELS.TOGGLE_MAXIMIZE, () => {
    const win = BrowserWindow.getFocusedWindow() ?? activeMainWindow;
    if (!win) {
      return;
    }
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
  });

  ipcMain.handle(WINDOW_CONTROLS_IPC_CHANNELS.CLOSE, () => {
    const win = BrowserWindow.getFocusedWindow() ?? activeMainWindow;
    win?.close();
  });
}

function createMainWindow(container: MainContainer): BrowserWindow {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 920,
    minHeight: 620,
    title: 'Bento IDE',
    frame: false,
    backgroundColor: '#181a1f',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  activeMainWindow = mainWindow;
  // Desde o início do processo: quanto a pessoa espera até ver a janela pronta.
  mainWindow.webContents.once('did-finish-load', () => container.logger.timing('window.ready', process.uptime() * 1000));
  container.attachWindow(mainWindow);
  mainWindow.on('close', () => {
    container.shutdown();
  });

  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  return mainWindow;
}

// O mesmo do instalador do Windows: é por ele que a barra de tarefas junta a janela ao atalho.
app.setAppUserModelId('dev.bento.ide');
const container = new MainContainer();
const appRelease = buildAppRelease(container.logger);

process.on('uncaughtException', (error) => {
  container.logger.error({
    scope: 'main-process',
    event: 'process.uncaught_exception',
    message: error.message,
    error
  });
});

process.on('unhandledRejection', (reason) => {
  const message = reason instanceof Error ? reason.message : String(reason);
  container.logger.error({
    scope: 'main-process',
    event: 'process.unhandled_rejection',
    message,
    error: reason
  });
});

void app.whenReady().then(() => {
  container.logger.timing('app.ready', process.uptime() * 1000);
  nativeTheme.themeSource = 'dark';
  container.registerIpcHandlers();
  buildAppUpdate({ release: appRelease, shutdown: () => container.shutdown(), tabs: container.tabs }).register();
  registerWindowControlsIpc();
  createMainWindow(container);
  appRelease.start();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow(container);
    }
  });
});

app.on('before-quit', () => {
  container.shutdown();
  appRelease.installPending();
  app.exit(0);
});

app.on('window-all-closed', () => {
  container.shutdown();
  appRelease.installPending();
  if (process.platform !== 'darwin') {
    app.exit(0);
  }
});
