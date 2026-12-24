import { type AgentProbe, type AgentSessionProbe, claudeSessionName, type SessionPaneState, type TabSessionStateGateway } from '@bento/core-domain';
import { type RunningProcess, type RunningProcesses } from '../../../shared/runningProcesses';
import { type SessionScreens } from '../../task-tabs';
import { type SessionInfo } from './sessionProtocol';
import { type SessionServiceClient } from './SessionServiceClient';

type Lister = Pick<SessionServiceClient, 'list'>;

/** Programas abertos por cada shell parado: um deles pode ter sido digitado pela pessoa. */
async function childrenOf(sessions: ReadonlyArray<SessionInfo>, processes: RunningProcesses): Promise<ReadonlyMap<number, ReadonlyArray<RunningProcess>>> {
  const children = new Map<number, RunningProcess[]>(sessions.flatMap(({ atShell, pid }) => (atShell && pid !== null ? [[pid, []]] : [])));
  if (children.size > 0) {
    for (const item of await processes.list()) {
      const parent = await item.parent();
      children.get(parent?.pid ?? -1)?.push(item);
    }
  }
  return children;
}

const isClaude = ({ args }: RunningProcess): boolean => args.slice(0, 2).some((arg) => /(?:^|[\\/])claude(?:\.exe)?$|[\\/]claude-code[\\/]/i.test(arg));

/** Estado do Claude de cada aba pelo que o serviço sabe da sessão; nunca lê a tela. */
export class ServiceAgentProbe implements AgentSessionProbe {
  public constructor(
    private readonly client: Lister,
    private readonly processes: RunningProcesses
  ) {}

  public async probeAll(names: ReadonlyArray<string>): Promise<ReadonlyMap<string, AgentProbe>> {
    const wanted = new Map(names.map((name) => [claudeSessionName(name), name]));
    const sessions = (await this.client.list().catch(() => [])).filter((session) => wanted.has(session.name));
    const children = await childrenOf(sessions, this.processes);
    return new Map(
      sessions.map((session) => [
        wanted.get(session.name) ?? session.name,
        {
          sessionExists: true,
          // Depois que o Claude da aba sai, a pessoa ainda pode abrir outro no shell que sobrou.
          claudeRunning: session.alive && (!session.atShell || (children.get(session.pid ?? -1) ?? []).some(isClaude)),
          paneTitle: session.title,
          lastActivityEpochSec: session.lastActivityEpochSec
        }
      ])
    );
  }
}

/** Sessões abertas e se há um shell parado na frente (R76). Falha de leitura sobe: nunca vira "sem sessões". */
export class ServiceTabSessionStates implements TabSessionStateGateway {
  public constructor(
    private readonly client: Lister,
    private readonly processes: RunningProcesses
  ) {}

  public async readAll(): Promise<ReadonlyArray<SessionPaneState>> {
    const sessions = await this.client.list();
    const children = await childrenOf(sessions, this.processes);
    return sessions.map(({ name, alive, atShell, pid }) => ({ session: name, alive, shellInFront: atShell && children.get(pid ?? -1)?.length === 0 }));
  }
}

/** Telas pedidas ao serviço. */
export class ServiceSessionScreens implements SessionScreens {
  public constructor(
    private readonly client: Pick<SessionServiceClient, 'list' | 'screens'>,
    /** Faz a mesma pergunta num processo à parte e espera a resposta. */
    private readonly askSync: (request: { readonly op: 'list' } | { readonly op: 'screens'; readonly names: ReadonlyArray<string> }) => unknown
  ) {}

  public async read(choose: (names: ReadonlyArray<string>) => ReadonlyArray<string>): Promise<ReadonlyMap<string, string>> {
    const names = choose((await this.client.list()).map((session) => session.name));
    return new Map(names.length > 0 ? Object.entries(await this.client.screens(names)) : []);
  }

  public readSync(choose: (names: ReadonlyArray<string>) => ReadonlyArray<string>): ReadonlyMap<string, string> {
    const names = choose((this.askSync({ op: 'list' }) as ReadonlyArray<SessionInfo>).map((session) => session.name));
    return new Map(names.length > 0 ? Object.entries(this.askSync({ op: 'screens', names }) as Record<string, string>) : []);
  }
}
