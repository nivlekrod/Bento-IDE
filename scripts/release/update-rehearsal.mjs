// O atualizador de verdade do Bento instalado no Windows, sem o Electron e sem a internet: lê o latest.yml do
// pacote, baixa o instalador, confere o sha512 e diz como o chamaria.
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';

// `require`: o `import` leria o `autoUpdater` do módulo, que só existe dentro do Electron.
const require = createRequire(import.meta.url);

/** `config` é o app-update.yml do Bento instalado; `work`, a pasta em que o instalador é baixado. */
export async function rehearseUpdate({ dist, config, work }) {
  const { NsisUpdater } = require('electron-updater');
  const { ElectronHttpExecutor } = require('electron-updater/out/electronHttpExecutor');
  const server = http.createServer((request, response) => {
    const file = path.join(dist, path.basename(new URL(request.url, 'http://127.0.0.1').pathname));
    if (fs.existsSync(file)) fs.createReadStream(file).pipe(response);
    else response.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const app = { version: '0.0.0-0', name: 'bento-ide', isPackaged: true, appUpdateConfigPath: config, userDataPath: work, baseCachePath: work, whenReady: async () => undefined, onQuit: () => undefined };
    const updater = new NsisUpdater(null, app);
    updater.httpExecutor = new ElectronHttpExecutor();
    updater.httpExecutor.createRequest = (options, callback) => http.request(options, callback);
    updater.setFeedURL({ provider: 'generic', url: `http://127.0.0.1:${server.address().port}` });
    let call = null;
    updater.spawnLog = async (program, args) => {
      call = { program, args };
      return true;
    };
    const found = await updater.checkForUpdates();
    await found.downloadPromise;
    updater.install(true, false);
    return { version: found.updateInfo.version, ...call };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
