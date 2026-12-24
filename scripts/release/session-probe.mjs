// Mexe nas sessões de terminal pelo mesmo código do app, sem abrir janela. Empacotado com o esbuild para
// rodar com o Node ou com o próprio Bento instalado (ELECTRON_RUN_AS_NODE).
//   node <saída> <pasta das sessões> <arquivo da resposta> [nome da sessão a abrir | --stop]
import path from 'node:path';
import { build } from 'esbuild';

const ROOT = path.resolve(import.meta.dirname, '../..');
const MAIN = './packages/desktop-shell/src/main';

const SOURCE = `
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSessionSystem } from '${MAIN}/bootstrap/sessionSystem';
import { sessionAddressOf, SessionServiceClient } from '${MAIN}/features/session-service';
import { createOutlivingLaunch } from '${MAIN}/platform/outlivingLaunch';
import { createRunningProcesses } from '${MAIN}/platform/runningProcesses';

const [, , folder, answer, wanted] = process.argv;
const socketPath = path.join(folder, 'bento.sock');
const serviceEntry = path.join(path.dirname(process.execPath), 'resources/app.asar/out/main/sessionService.js');
const packaged = { env: process.env, execPath: process.execPath, versions: { ...process.versions, electron: '1' } };
const system = createSessionSystem('win32', { env: process.env, socketPath, serviceEntry, outlive: createOutlivingLaunch('win32', process.env, packaged) });

async function run() {
  if (wanted === '--stop') {
    await new SessionServiceClient({ address: sessionAddressOf(socketPath), startService: () => undefined }).stop();
  } else if (wanted) {
    await system.terminals.ensureSession({ sessionName: wanted, workingDirectory: os.tmpdir(), tabIndex: 1, portOffset: 0 });
  }
  const service = (await createRunningProcesses('win32', process.env).list()).find((item) => item.args.at(-1) === socketPath && item.args[1]?.endsWith('sessionService.js'));
  return { sessions: Object.fromEntries(await system.processIds()), service: service?.args[0] ?? null };
}
run().then((result) => result, (error) => ({ error: String(error?.stack ?? error) })).then((result) => {
  fs.writeFileSync(answer, JSON.stringify(result));
  process.exit(0);
});
`;

/** Grava o programa em `outfile`. */
export async function buildSessionProbe(outfile) {
  await build({
    stdin: { contents: SOURCE, resolveDir: ROOT, loader: 'ts' },
    alias: { '@bento/core-domain': path.join(ROOT, 'packages/core-domain/src/index.ts') },
    bundle: true,
    platform: 'node',
    external: ['electron'],
    logLevel: 'error',
    // Módulo do app que cita o Electron carrega, mas não há Electron ali.
    banner: { js: "{const M=require('module'),load=M._load;M._load=(id,...rest)=>id==='electron'?{}:load(id,...rest)}" },
    outfile
  });
}
