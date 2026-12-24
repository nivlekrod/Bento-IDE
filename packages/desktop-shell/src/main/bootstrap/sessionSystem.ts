import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { type AgentSessionProbe, type TabSessionStateGateway } from '@bento/core-domain';
import { TmuxAgentProbe, TmuxTabSessionStateAdapter } from '../features/agents';
import { powerShellHistoryPaths, shellHistoryPaths, type ShellHistoryPaths } from '../features/command-mirror';
import { createWindowsSessionLaunch, ServiceAgentProbe, ServiceSessionAdapter, ServiceSessionScreens, ServiceTabSessionStates, sessionAddressOf, SessionServiceClient } from '../features/session-service';
import { readTmuxPanePids } from '../features/resources';
import { resolveDefaultTmuxSocketPath, resolvePythonTerminalEnv, type SessionScreens, type SessionTerminals, TmuxCliSessionAdapter, TmuxSessionScreens } from '../features/task-tabs';
import { dataDirectoriesFor } from '../platform/dataDirectories';
import { createProgramLookup } from '../platform/programLookup';
import { createRunningProcesses } from '../platform/runningProcesses';
import { findWindowsShells } from '../platform/windowsShells';
import { launchInPlace, type OutlivingLaunch, resolveNodeRuntime, toUnpackedPath } from '../shared/nodeRuntime';

type Env = Readonly<Record<string, string | undefined>>;

/** Tudo o que o Bento pergunta ou pede às sessões de terminal, no jeito deste sistema. */
export interface SessionSystem {
  /** Endereço das sessões; a pasta dele guarda o que só vale enquanto elas vivem (espelhos, fila de comandos). */
  readonly socketPath: string;
  /** Quem guarda as sessões existe nesta máquina (o serviço do Windows vem com o Bento). */
  readonly isInstalled: () => Promise<boolean>;
  readonly terminals: SessionTerminals;
  readonly agentProbe: AgentSessionProbe;
  readonly tabStates: TabSessionStateGateway;
  readonly screens: SessionScreens;
  /** Processo de cada sessão viva: dali saem todos os que ela abriu. */
  readonly processIds: () => Promise<ReadonlyMap<string, ReadonlyArray<number>>>;
  /** Variáveis com que o Theia acha as sessões (e o shell de quem abre um terminal fora delas). */
  readonly viewerEnvironment: () => Promise<Readonly<Record<string, string>>>;
  /** Hook e fila dos comandos digitados no terminal comum de cada aba (R71). */
  readonly shellHistory: ShellHistoryPaths;
}

export interface SessionSystemOptions {
  readonly env: Env;
  /** Outro endereço, longe das sessões do Bento aberto (testes). */
  readonly socketPath?: string;
  /** Arquivo do serviço de sessões (Windows). */
  readonly serviceEntry: string;
  /** Como abrir o serviço para ele não fechar com o Bento; sem isso, de onde está. */
  readonly outlive?: OutlivingLaunch;
}

/** O que o serviço precisa do Windows; o ambiente do Bento, que pode ter segredo, não vai junto. */
const SERVICE_ENVIRONMENT = new Set(['APPDATA', 'COMSPEC', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'PATH', 'PATHEXT', 'PROGRAMDATA', 'SYSTEMDRIVE', 'SYSTEMROOT', 'TEMP', 'TMP', 'USERPROFILE', 'WINDIR']);

function linuxSessions(socketPath: string): SessionSystem {
  const shellHistory = shellHistoryPaths(path.dirname(socketPath));
  return {
    socketPath,
    shellHistory,
    viewerEnvironment: async () => ({ BENTO_TMUX_SOCKET: socketPath }),
    isInstalled: () => fs.access('/usr/bin/tmux', fs.constants.X_OK).then(() => true, () => false),
    terminals: new TmuxCliSessionAdapter(socketPath, undefined, undefined, shellHistory),
    agentProbe: new TmuxAgentProbe(socketPath),
    tabStates: new TmuxTabSessionStateAdapter(socketPath),
    screens: new TmuxSessionScreens(socketPath),
    processIds: () => readTmuxPanePids(socketPath)
  };
}

function windowsSessions(socketPath: string, { env, serviceEntry, outlive = launchInPlace() }: SessionSystemOptions): SessionSystem {
  const runtime = resolveNodeRuntime();
  const kept = Object.entries(env).filter(([key]) => SERVICE_ENVIRONMENT.has(key.toUpperCase()));
  const environment = Object.fromEntries(kept);
  const address = sessionAddressOf(socketPath);
  const client = new SessionServiceClient({
    address,
    startService: async () => {
      const { command, env: extra, file } = await outlive(serviceEntry);
      const service = spawn(command, [file, socketPath], { env: { ...environment, ...extra }, windowsHide: true, cwd: path.dirname(socketPath), detached: true, stdio: 'ignore' });
      // Não abriu: quem pediu a sessão recebe o erro ao desistir de esperar.
      service.on('error', () => undefined);
      service.unref();
    }
  });
  const processes = createRunningProcesses('win32', env);
  const programs = createProgramLookup('win32', env, env['USERPROFILE'] ?? os.homedir());
  const shells = () => findWindowsShells(env, programs);
  const shellHistory = powerShellHistoryPaths(path.dirname(socketPath));
  const launchOf = createWindowsSessionLaunch({
    shells,
    locate: (name) => programs.find(name),
    history: shellHistory
  });
  return {
    socketPath,
    shellHistory,
    viewerEnvironment: async () => ({ BENTO_SESSION_PIPE: address.pipe, BENTO_SESSION_TOKEN_FILE: address.tokenFile, THEIA_SHELL: (await shells()).interactive }),
    isInstalled: async () => true,
    terminals: new ServiceSessionAdapter({ client, launchOf, baseEnvironment: env, projectEnvironment: resolvePythonTerminalEnv }),
    agentProbe: new ServiceAgentProbe(client, processes),
    tabStates: new ServiceTabSessionStates(client, processes),
    processIds: async () => new Map((await client.list().catch(() => [])).map(({ name, pid }) => [name, pid === null ? [] : [pid]])),
    screens: new ServiceSessionScreens(client, (request) => {
      const { status, stdout } = spawnSync(runtime.command, [toUnpackedPath(serviceEntry), socketPath, 'ask'], { env: { ...environment, ...runtime.env }, windowsHide: true, input: JSON.stringify(request), encoding: 'utf8', timeout: 5000, maxBuffer: 64 * 1024 * 1024 });
      if (status !== 0) {
        throw new Error('O serviço de sessões não respondeu.');
      }
      return JSON.parse(stdout);
    })
  };
}

export function createSessionSystem(platform: NodeJS.Platform, options: SessionSystemOptions): SessionSystem {
  if (platform !== 'win32') {
    return linuxSessions(options.socketPath ?? resolveDefaultTmuxSocketPath());
  }
  const folder = path.join(dataDirectoriesFor(platform, options.env, os.homedir()).profiles, 'sessions');
  return windowsSessions(options.socketPath ?? options.env['BENTO_TMUX_SOCKET']?.trim() ?? path.join(folder, 'bento.sock'), options);
}
