import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { askService } from '../features/session-service/infrastructure/SessionConnection';
import { ensureSessionToken, sessionAddressOf } from '../features/session-service/infrastructure/sessionAddress';
import { type ServiceRequest } from '../features/session-service/infrastructure/sessionProtocol';
import { SessionServer } from '../features/session-service/infrastructure/SessionServer';
import { createWindowsConsoles } from '../features/session-service/infrastructure/windowsConsoles';
import { createWindowsSessionProcesses } from '../platform/windowsSessionProcesses';

/** O `node-pty` abre um ajudante a cada console fechado e não pede para esconder a janela dele. */
function hideHelperWindows(): void {
  const { fork } = childProcess;
  childProcess.fork = ((file: string, args: ReadonlyArray<string>, options: childProcess.ForkOptions) =>
    fork(file, args, { ...options, windowsHide: true } as childProcess.ForkOptions)) as typeof fork;
}

/** Guarda as sessões de terminal até ninguém precisar mais; outro serviço já atendendo, só sai. */
async function serve(socketPath: string): Promise<void> {
  hideHelperWindows();
  const address = sessionAddressOf(socketPath);
  const processes = createWindowsSessionProcesses(process.env);
  const consoles = createWindowsConsoles(processes);
  // Um programa que o Windows recusa não pode levar as outras sessões junto.
  process.on('uncaughtException', consoles.fail);
  const server = new SessionServer({
    token: ensureSessionToken(address),
    openConsole: consoles.open,
    processes,
    windowsBuild: Number(os.release().split('.')[2] ?? 0),
    finished: () => process.exit(0)
  });
  await server.listen(address.pipe).catch(() => process.exit(0));
}

/** Uma pergunta só, para quem não pode esperar uma promessa (o app fechando): pedido na entrada, resposta na saída. */
async function ask(socketPath: string): Promise<void> {
  const { pipe, tokenFile } = sessionAddressOf(socketPath);
  const answer = await askService(pipe, fs.readFileSync(tokenFile, 'utf8'), JSON.parse(fs.readFileSync(0, 'utf8')) as ServiceRequest);
  fs.writeSync(1, JSON.stringify(answer));
}

const [, , socketPath = '', mode] = process.argv;
void (mode === 'ask' ? ask(socketPath).catch(() => process.exit(1)) : serve(socketPath));
