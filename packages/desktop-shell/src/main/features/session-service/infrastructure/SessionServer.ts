import net from 'node:net';
import { type SessionProcesses } from '../../../shared/sessionProcesses';
import { type ConsoleOpener } from './ConsoleOpener';
import { ServiceSession, type SessionViewer } from './ServiceSession';
import { encodeMessage, messageReader, newNonce, PROTOCOL_VERSION, proofOf, sameProof, type ServiceMessage, type ServiceRequest } from './sessionProtocol';

const LOCAL_PIPE = '\\\\.\\pipe\\';
const HANDSHAKE_LIMIT_MS = 5000;
/** Sem sessão e sem ninguém ligado por esse tempo, o serviço sai. */
const IDLE_LIMIT_MS = 60_000;

export interface SessionServerDeps {
  readonly token: string;
  readonly openConsole: ConsoleOpener;
  readonly processes: Pick<SessionProcesses, 'familyOf' | 'end'>;
  readonly windowsBuild: number;
  /** Pediram para parar, ou ninguém usa mais. */
  readonly finished: () => void;
  readonly idleLimitMs?: number;
}

/** Uma ligação já conferida: uma sessão por vez, e as respostas na ordem dos pedidos. */
interface Peer extends SessionViewer {
  session: ServiceSession | null;
}

type Handlers = { readonly [Op in ServiceRequest['op']]: (request: Extract<ServiceRequest, { op: Op }>, peer: Peer) => unknown };

/** Guarda as sessões de terminal vivas com o Bento fechado; só conversa com quem prova ter o token. */
export class SessionServer {
  private readonly sessions = new Map<string, ServiceSession>();
  private readonly server = net.createServer((socket) => this.accept(socket));
  private readonly sockets = new Set<net.Socket>();
  private idle: NodeJS.Timeout | null = null;

  public constructor(private readonly deps: SessionServerDeps) {}

  /** Falha se outro serviço já atende neste endereço: quem chegou depois sai. */
  public async listen(address: string): Promise<void> {
    if (!address.startsWith(LOCAL_PIPE)) {
      throw new Error('O serviço de sessões só atende num pipe desta máquina.');
    }
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(address, resolve);
    });
    this.watchIdle();
  }

  private readonly handlers: Handlers = {
    list: () => [...this.sessions.values()].map((session) => session.info()),
    create: async ({ launch }) => {
      if (this.sessions.has(launch.name)) {
        return false;
      }
      const session: ServiceSession = new ServiceSession(launch, {
        openConsole: this.deps.openConsole,
        windowsBuild: this.deps.windowsBuild,
        gone: () => {
          this.sessions.delete(launch.name);
          this.watchIdle();
        }
      });
      this.sessions.set(launch.name, session);
      await session.start();
      return true;
    },
    kill: ({ names }) => this.kill(names),
    screens: async ({ names }) => {
      const found = names.flatMap((name) => [this.sessions.get(name)].flatMap((session) => (session ? [{ name, session }] : [])));
      return Object.fromEntries(await Promise.all(found.map(async ({ name, session }) => [name, await session.text()])));
    },
    attach: ({ name, cols, rows }, peer) => {
      const session = this.sessions.get(name);
      if (!session) {
        throw new Error('A sessão não existe mais.');
      }
      peer.session = session;
      return session.attach(peer, { cols, rows });
    },
    write: ({ data }, peer) => peer.session?.write(data),
    resize: ({ cols, rows }, peer) => void peer.session?.resize({ cols, rows }),
    stop: async () => {
      // Quem chegar agora já vê que não há serviço.
      this.server.close();
      await this.kill([...this.sessions.keys()]);
      return null;
    }
  };

  /** Quem se soltou do console é achado antes e encerrado depois: fechado o console, ninguém mais liga um ao outro. */
  private async kill(names: ReadonlyArray<string>): Promise<null> {
    const targets = names.flatMap((name) => this.sessions.get(name) ?? []);
    const pids = targets.flatMap((session) => session.info().pid ?? []);
    const family = pids.length > 0 ? await this.deps.processes.familyOf(pids).catch(() => pids) : [];
    targets.forEach((session) => session.close());
    names.forEach((name) => this.sessions.delete(name));
    await this.deps.processes.end(family);
    this.watchIdle();
    return null;
  }

  private accept(socket: net.Socket): void {
    this.sockets.add(socket);
    this.watchIdle();
    socket.setEncoding('utf8');
    const send = (message: unknown): void => void (socket.writable && socket.write(encodeMessage(message)));
    const peer: Peer = { session: null, send, backlog: () => socket.writableLength, isOpen: () => socket.writable };
    const deadline = setTimeout(() => socket.destroy(), HANDSHAKE_LIMIT_MS);
    const serviceNonce = newNonce();
    let clientNonce: string | null = null;
    let trusted = false;
    let turn: Promise<void> = Promise.resolve();

    const greet = (message: { readonly version?: unknown; readonly nonce?: unknown; readonly proof?: unknown }): void => {
      if (clientNonce === null) {
        clientNonce = String(message.nonce);
        const proof = proofOf(this.deps.token, 'service', clientNonce, serviceNonce);
        send({ version: PROTOCOL_VERSION, nonce: serviceNonce, proof });
        return;
      }
      trusted = sameProof(proofOf(this.deps.token, 'client', clientNonce, serviceNonce), message.proof);
      if (!trusted) {
        socket.destroy();
      }
      clearTimeout(deadline);
    };
    const read = messageReader((message) => {
      if (!trusted) {
        greet(message as object);
        return;
      }
      turn = turn.then(() => this.answer(message as ServiceRequest, peer, socket));
    });

    socket.on('data', (chunk: string) => {
      try {
        read(chunk);
      } catch {
        // Não é a conversa do Bento.
        socket.destroy();
      }
    });
    socket.on('drain', () => peer.session?.balance());
    socket.on('error', () => undefined);
    socket.on('close', () => {
      clearTimeout(deadline);
      this.sockets.delete(socket);
      peer.session?.detach(peer);
      this.watchIdle();
    });
  }

  private async answer(request: ServiceRequest, peer: Peer, socket: net.Socket): Promise<void> {
    try {
      const handle = this.handlers[request.op] as (request: ServiceRequest, peer: Peer) => unknown;
      const result = await handle(request, peer);
      if (result !== undefined) {
        peer.send({ result } satisfies ServiceMessage);
      }
    } catch (error: unknown) {
      peer.send({ error: error instanceof Error ? error.message : 'Erro no serviço de sessões.' } satisfies ServiceMessage);
    }
    if (request.op === 'stop') {
      socket.end(() => this.deps.finished());
    }
  }

  private watchIdle(): void {
    if (this.idle) {
      clearTimeout(this.idle);
      this.idle = null;
    }
    if (this.sessions.size === 0 && this.sockets.size === 0) {
      this.idle = setTimeout(() => {
        this.server.close();
        this.deps.finished();
      }, this.deps.idleLimitMs ?? IDLE_LIMIT_MS);
    }
  }
}
