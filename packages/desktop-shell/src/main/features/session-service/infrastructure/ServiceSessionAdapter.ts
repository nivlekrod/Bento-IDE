import { type EnsureTerminalSessionRequest } from '@bento/core-domain';
import { type SessionTerminals } from '../../task-tabs';
import { type SessionServiceClient } from './SessionServiceClient';
import { type SessionLaunch } from './sessionProtocol';

type Env = Readonly<Record<string, string | undefined>>;
type ResolveEnvironment = Parameters<SessionTerminals['setSessionEnvironment']>[0];

export interface ServiceSessionAdapterDeps {
  readonly client: Pick<SessionServiceClient, 'list' | 'create' | 'kill'>;
  readonly launchOf: (request: EnsureTerminalSessionRequest, env: Readonly<Record<string, string>>) => Promise<SessionLaunch>;
  /** Ambiente do app, a base de toda sessão. */
  readonly baseEnvironment: Env;
  /** Ambiente do projeto na pasta da sessão (virtualenv Python, R52). */
  readonly projectEnvironment: (directory: string) => Promise<Record<string, string>>;
}

/** O que é só do processo do Bento e atrapalharia os programas da pessoa. */
const APP_ONLY = ['ELECTRON_RUN_AS_NODE'];

/** Junta ambientes; o último vence. No Windows `Path` e `PATH` são a mesma variável. */
export function mergeEnvironments(layers: ReadonlyArray<Env>, removed: ReadonlyArray<string>): Record<string, string> {
  const merged = new Map<string, readonly [string, string]>();
  for (const layer of layers) {
    for (const [key, value] of Object.entries(layer)) {
      if (value !== undefined) {
        merged.set(key.toUpperCase(), [merged.get(key.toUpperCase())?.[0] ?? key, value]);
      }
    }
  }
  removed.forEach((key) => merged.delete(key.toUpperCase()));
  return Object.fromEntries(merged.values());
}

/** Sessões de terminal do Bento no serviço dele, que segue aberto com o app fechado. */
export class ServiceSessionAdapter implements SessionTerminals {
  private sessionEnvironment: ResolveEnvironment = async () => ({});

  public constructor(private readonly deps: ServiceSessionAdapterDeps) {}

  public setSessionEnvironment(resolve: ResolveEnvironment): void {
    this.sessionEnvironment = resolve;
  }

  public async hasSession(sessionName: string): Promise<boolean> {
    return (await this.listSessions()).includes(sessionName);
  }

  public async listSessions(): Promise<string[]> {
    return (await this.deps.client.list()).map((session) => session.name);
  }

  public async ensureSession(request: EnsureTerminalSessionRequest): Promise<void> {
    if (await this.hasSession(request.sessionName)) {
      return;
    }
    const extra = await this.sessionEnvironment(request).catch(() => ({}));
    const layers = [
      this.deps.baseEnvironment,
      // UTF-8 de ponta a ponta e cores de verdade, sem mudar nada na máquina.
      { PYTHONUTF8: '1', COLORTERM: 'truecolor' },
      await this.deps.projectEnvironment(request.workingDirectory),
      extra,
      request.environment ?? {},
      { BENTO_TAB_INDEX: String(request.tabIndex), BENTO_PORT_OFFSET: String(request.portOffset) }
    ];
    const environment = mergeEnvironments(layers, [...APP_ONLY, ...(request.unsetEnvironment ?? [])]);
    await this.deps.client.create(await this.deps.launchOf(request, environment));
  }

  public async killSession(sessionName: string): Promise<void> {
    await this.killSessions([sessionName]);
  }

  public async killSessions(sessionNames: ReadonlyArray<string>): Promise<void> {
    await this.deps.client.kill(sessionNames);
  }
}
