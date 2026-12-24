import fs from 'node:fs';
import net from 'node:net';
import { expect, vi } from 'vitest';
import { type SessionAddress } from '../../packages/desktop-shell/src/main/features/session-service/infrastructure/sessionAddress';
import { encodeMessage, messageReader, proofOf, type ServiceMessage, type ServiceRequest } from '../../packages/desktop-shell/src/main/features/session-service/infrastructure/sessionProtocol';

export interface SessionViewer {
  readonly socket: net.Socket;
  readonly send: (request: ServiceRequest) => void;
  readonly messages: ReadonlyArray<ServiceMessage>;
  /** Tudo o que esta ligação mostrou até agora: a tela e o que veio depois. */
  readonly shown: () => string;
  readonly isClosed: () => boolean;
}

/** Uma ligação ao serviço de sessões que fica aberta, como a do terminal do Theia. */
export async function connectToService({ pipe, tokenFile }: SessionAddress, token = fs.readFileSync(tokenFile, 'utf8')): Promise<SessionViewer> {
  const socket = net.connect(pipe);
  socket.setEncoding('utf8');
  const messages: ServiceMessage[] = [];
  let greeted = false;
  let closed = false;
  socket.on('error', () => undefined);
  socket.on('close', () => {
    closed = true;
  });
  const read = messageReader((message) => {
    if (greeted) {
      messages.push(message as ServiceMessage);
      return;
    }
    greeted = true;
    socket.write(encodeMessage({ proof: proofOf(token, 'client', 'nosso', String((message as { nonce: unknown }).nonce)) }));
  });
  socket.on('data', read);
  socket.write(encodeMessage({ version: 1, nonce: 'nosso' }));
  await vi.waitFor(() => expect(greeted).toBe(true), { timeout: 20_000, interval: 20 });
  return {
    socket,
    messages,
    send: (request) => void socket.write(encodeMessage(request)),
    shown: () => messages.map((message) => ('data' in message ? message.data : 'result' in message ? String(message.result) : '')).join(''),
    isClosed: () => closed
  };
}
