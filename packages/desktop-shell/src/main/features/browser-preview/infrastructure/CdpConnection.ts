export type CdpParams = Record<string, unknown>;

export interface CdpEvent {
  readonly method: string;
  readonly params: CdpParams;
  readonly sessionId?: string | undefined;
}

interface CdpMessage {
  readonly id?: number;
  readonly result?: CdpParams;
  readonly error?: { readonly message: string };
  readonly method?: string;
  readonly params?: CdpParams;
  readonly sessionId?: string;
}

interface Pending {
  readonly resolve: (value: CdpParams) => void;
  readonly reject: (error: Error) => void;
  readonly sessionId: string | undefined;
}

/** Cliente mínimo do Chrome DevTools Protocol sobre o WebSocket nativo do Node (sem dependência nova). */
export class CdpConnection {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Set<(event: CdpEvent) => void>();

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener('message', (message) => this.handle(String(message.data)));
    socket.addEventListener('close', () => this.failWhere(() => true, 'Conexão com o navegador encerrada.'));
  }

  public static open(wsUrl: string, timeoutMs = 5000): Promise<CdpConnection> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        socket.close();
        reject(new Error('O navegador não respondeu.'));
      }, timeoutMs);
      socket.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(new CdpConnection(socket));
      }, { once: true });
      socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('Falha ao conectar no navegador.'));
      }, { once: true });
    });
  }

  public send(method: string, params: CdpParams = {}, sessionId?: string): Promise<CdpParams> {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, sessionId });
      this.socket.send(JSON.stringify(payload));
    });
  }

  public onEvent(listener: (event: CdpEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public close(): void {
    this.socket.close();
  }

  private handle(raw: string): void {
    const message = JSON.parse(raw) as CdpMessage;
    if (typeof message.id === 'number') {
      this.settle(message.id, message);
      return;
    }
    if (message.method === 'Target.detachedFromTarget') {
      // O navegador não responde ao que estava pendente na página que fechou: sem isto, quem espera fica preso.
      const closed = message.params?.sessionId;
      this.failWhere((pending) => pending.sessionId !== undefined && pending.sessionId === closed, 'A página foi fechada.');
    }
    if (message.method) {
      const event: CdpEvent = { method: message.method, params: message.params ?? {}, sessionId: message.sessionId };
      this.listeners.forEach((listener) => listener(event));
    }
  }

  private settle(id: number, message: CdpMessage): void {
    const pending = this.pending.get(id);
    this.pending.delete(id);
    if (message.error) {
      pending?.reject(new Error(message.error.message));
      return;
    }
    pending?.resolve(message.result ?? {});
  }

  private failWhere(matches: (pending: Pending) => boolean, reason: string): void {
    for (const [id, pending] of this.pending) {
      if (matches(pending)) {
        this.pending.delete(id);
        pending.reject(new Error(reason));
      }
    }
  }
}
