import crypto from 'node:crypto';

/**
 * Muda quando uma mensagem deixa de ser entendida por um serviço que já estava aberto. O Bento novo
 * encerra o serviço de outra versão: por isso o cumprimento e o pedido `stop` nunca mudam.
 */
export const PROTOCOL_VERSION = 1;

/** Um programa da sessão; cada um abre num console novo, na mesma tela. */
export interface SessionStep {
  readonly program: string;
  readonly args: ReadonlyArray<string>;
  /** Aviso na tela antes de abrir. */
  readonly notice?: string;
  /** Só abre se o anterior saiu com erro. */
  readonly afterFailure?: boolean;
}

/** Tudo o que o serviço precisa para abrir uma sessão, já no jeito do sistema. */
export interface SessionLaunch {
  readonly name: string;
  readonly cwd: string;
  /** Ambiente inteiro da sessão: o do serviço nunca passa para ela. */
  readonly env: Readonly<Record<string, string>>;
  /** Em ordem; o último é o shell que fica. Vazio: só a tela. */
  readonly steps: ReadonlyArray<SessionStep>;
  /** Em vez dos programas: mostra o arquivo enquanto cresce, até existir `<arquivo>.done`. */
  readonly follow?: string;
  /** Tela guardada, mostrada antes de tudo. */
  readonly replayFile?: string;
  readonly intro?: string;
  /** Texto do fim; `{code}` vira o código de saída. */
  readonly outro?: string;
  /** Ao terminar, a tela fica com a saída, sem processo nenhum. */
  readonly keepOutputOnExit: boolean;
}

export interface SessionInfo {
  readonly name: string;
  readonly alive: boolean;
  /** Processo da frente do console; null sem console. */
  readonly pid: number | null;
  /** O programa da sessão já saiu e sobrou o shell. */
  readonly atShell: boolean;
  readonly title: string;
  readonly lastActivityEpochSec: number;
}

export interface TerminalSize {
  readonly cols: number;
  readonly rows: number;
}

export type ServiceRequest =
  | { readonly op: 'list' }
  | { readonly op: 'create'; readonly launch: SessionLaunch }
  | { readonly op: 'kill'; readonly names: ReadonlyArray<string> }
  | { readonly op: 'screens'; readonly names: ReadonlyArray<string> }
  /** A resposta é a tela; dali em diante a conexão é daquela sessão. */
  | ({ readonly op: 'attach'; readonly name: string } & TerminalSize)
  | { readonly op: 'write'; readonly data: string }
  | ({ readonly op: 'resize' } & TerminalSize)
  | { readonly op: 'stop' };

export type ServiceMessage =
  | { readonly result: unknown }
  | { readonly error: string }
  | { readonly data: string }
  /** A sessão ligada acabou. */
  | { readonly exit: number };

/** Cada mensagem é um JSON numa linha; devolve quem junta os pedaços que chegam. */
export function messageReader(onMessage: (message: unknown) => void): (chunk: string) => void {
  let pending: string[] = [];
  return (chunk) => {
    const lines = chunk.split('\n');
    const last = lines.pop() ?? '';
    for (const line of lines) {
      const text = pending.join('') + line;
      pending = [];
      onMessage(JSON.parse(text));
    }
    if (last !== '') {
      pending.push(last);
    }
  };
}

export const encodeMessage = (message: unknown): string => `${JSON.stringify(message)}\n`;

export const newNonce = (): string => crypto.randomBytes(16).toString('hex');

/**
 * Prova de que o outro lado tem o token, sem mandar o token: outro usuário da máquina pode ler o
 * nome do pipe, e até criar um igual antes do Bento.
 */
export function proofOf(token: string, side: 'service' | 'client', clientNonce: string, serviceNonce: string): string {
  return crypto.createHmac('sha256', token).update(`${side}:${clientNonce}:${serviceNonce}`).digest('hex');
}

export function sameProof(expected: string, received: unknown): boolean {
  const [left, right] = [expected, String(received)].map((value) => crypto.createHash('sha256').update(value).digest());
  return left !== undefined && right !== undefined && crypto.timingSafeEqual(left, right);
}
