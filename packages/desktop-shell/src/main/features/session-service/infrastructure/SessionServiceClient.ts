import fs from 'node:fs';
import { ensureSessionToken, type SessionAddress } from './sessionAddress';
import { askService, ServiceFromOtherVersion, ServiceNotRunning } from './SessionConnection';
import { type ServiceRequest, type SessionInfo, type SessionLaunch } from './sessionProtocol';

const START_LIMIT_MS = 15_000;
const RETRY_MS = 50;
/** O que foi aberto pode ter saído logo, por achar outro que ainda estava fechando. */
const REOPEN_MS = 3000;

export interface SessionServiceClientDeps {
  readonly address: SessionAddress;
  /** Abre o serviço solto do Bento; ele segue vivo quando o app fecha. */
  readonly startService: () => void | Promise<void>;
}

/** O serviço de sessões visto pelo app. Só criar uma sessão abre o serviço; o resto pergunta ao que já existe. */
export class SessionServiceClient {
  private starting: Promise<void> | null = null;
  private replacing: Promise<unknown> | null = null;

  public constructor(private readonly deps: SessionServiceClientDeps) {}

  /** Falha de conversa nunca vira "sem sessões": só a falta do serviço vira (sem ele, sessão nenhuma existe). */
  public async list(): Promise<ReadonlyArray<SessionInfo>> {
    return ((await this.askIfRunning({ op: 'list' })) ?? []) as ReadonlyArray<SessionInfo>;
  }

  public async create(launch: SessionLaunch): Promise<void> {
    await this.ensureRunning();
    await this.ask({ op: 'create', launch });
  }

  public async kill(names: ReadonlyArray<string>): Promise<void> {
    await this.askIfRunning({ op: 'kill', names });
  }

  /** Tela de cada sessão que existe, com cores. */
  public async screens(names: ReadonlyArray<string>): Promise<Readonly<Record<string, string>>> {
    return ((await this.askIfRunning({ op: 'screens', names })) ?? {}) as Readonly<Record<string, string>>;
  }

  /** Encerra todas as sessões e o serviço. */
  public async stop(): Promise<void> {
    await this.askIfRunning({ op: 'stop' });
  }

  private ensureRunning(): Promise<void> {
    this.starting ??= this.start().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async start(): Promise<void> {
    ensureSessionToken(this.deps.address);
    let deadline = Date.now() + START_LIMIT_MS;
    for (let startedAt = 0; ; ) {
      try {
        await this.ask({ op: 'list' });
        return;
      } catch (error: unknown) {
        if (!(error instanceof ServiceNotRunning) || Date.now() > deadline) {
          throw error;
        }
      }
      if (Date.now() - startedAt > REOPEN_MS) {
        // Na primeira vez de uma versão, abrir inclui copiar o programa: a espera conta a partir daí.
        await this.deps.startService();
        startedAt = Date.now();
        deadline = Math.max(deadline, startedAt + REOPEN_MS);
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }

  private async askIfRunning(request: ServiceRequest): Promise<unknown> {
    try {
      return await this.ask(request);
    } catch (error: unknown) {
      if (error instanceof ServiceNotRunning) {
        return null;
      }
      throw error;
    }
  }

  private async ask(request: ServiceRequest): Promise<unknown> {
    const { pipe, tokenFile } = this.deps.address;
    const token = await fs.promises.readFile(tokenFile, 'utf8').catch(() => null);
    if (token === null) {
      throw new ServiceNotRunning('O serviço de sessões nunca foi aberto.');
    }
    try {
      return await askService(pipe, token, request);
    } catch (error: unknown) {
      if (!(error instanceof ServiceFromOtherVersion)) {
        throw error;
      }
      // Depois de atualizar o Bento: o antigo sai, e as abas voltam das fotos, como ao reiniciar o computador (R65).
      this.replacing ??= askService(pipe, token, { op: 'stop' }).finally(() => {
        this.replacing = null;
      });
      await this.replacing;
      throw new ServiceNotRunning('O serviço de sessões era de outra versão do Bento.');
    }
  }
}
