import net from 'node:net';
import { encodeMessage, messageReader, newNonce, PROTOCOL_VERSION, proofOf, sameProof, type ServiceMessage, type ServiceRequest } from './sessionProtocol';

/** Ninguém atende neste endereço: não há serviço, logo não há sessão. */
export class ServiceNotRunning extends Error {}

/** Serviço que outra versão do Bento deixou aberto: só dá para pedir que ele encerre. */
export class ServiceFromOtherVersion extends Error {}

const NOT_RUNNING = new Set(['ENOENT', 'ECONNREFUSED']);
const ANSWER_LIMIT_MS = 30_000;

interface Greeting {
  readonly version?: unknown;
  readonly nonce?: unknown;
  readonly proof?: unknown;
}

function connect(pipe: string): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(pipe);
    socket.once('connect', () => resolve(socket));
    socket.once('error', (error: NodeJS.ErrnoException) =>
      reject(NOT_RUNNING.has(error.code ?? '') ? new ServiceNotRunning('O serviço de sessões não está aberto.') : error)
    );
  });
}

/** Um pedido ao serviço: liga, confere os dois lados, pergunta, lê a resposta e desliga. */
export async function askService(pipe: string, token: string, request: ServiceRequest): Promise<unknown> {
  const socket = await connect(pipe);
  socket.setEncoding('utf8');
  const nonce = newNonce();
  try {
    return await new Promise((resolve, reject) => {
      const limit = setTimeout(() => reject(new Error('O serviço de sessões não respondeu.')), ANSWER_LIMIT_MS);
      const settle = (finish: () => void): void => {
        clearTimeout(limit);
        finish();
      };
      let greeted = false;
      const read = messageReader((message) => {
        if (!greeted) {
          greeted = true;
          const greeting = message as Greeting;
          // Pipe com o mesmo nome aberto por outro programa: nada é dito a ele.
          if (!sameProof(proofOf(token, 'service', nonce, String(greeting.nonce)), greeting.proof)) {
            settle(() => reject(new Error('Quem atende não é o serviço de sessões do Bento.')));
          } else if (greeting.version !== PROTOCOL_VERSION && request.op !== 'stop') {
            settle(() => reject(new ServiceFromOtherVersion('O serviço de sessões aberto é de outra versão do Bento.')));
          } else {
            socket.write(encodeMessage({ proof: proofOf(token, 'client', nonce, String(greeting.nonce)) }) + encodeMessage(request));
          }
          return;
        }
        const answer = message as ServiceMessage;
        settle(() => ('error' in answer ? reject(new Error(answer.error)) : resolve('result' in answer ? answer.result : null)));
      });
      socket.on('data', (chunk: string) => {
        try {
          read(chunk);
        } catch (error: unknown) {
          settle(() => reject(error as Error));
        }
      });
      socket.on('error', (error) => settle(() => reject(error)));
      socket.on('close', () => settle(() => reject(new Error('O serviço de sessões fechou a ligação.'))));
      socket.write(encodeMessage({ version: PROTOCOL_VERSION, nonce }));
    });
  } finally {
    socket.destroy();
  }
}
