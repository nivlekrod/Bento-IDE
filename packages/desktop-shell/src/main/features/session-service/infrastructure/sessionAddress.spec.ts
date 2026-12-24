import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { expectMode } from '@bento/test-support';
import { ensureSessionToken, sessionAddressOf } from './sessionAddress';

let root = '';

afterEach(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('endereço do serviço de sessões', () => {
  it('o segredo nasce uma vez, 0600, e nunca muda, também em pasta de usuário com acento', () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento João-'));
    const address = sessionAddressOf(path.join(root, 'sessions', 'bento.sock'));
    const token = ensureSessionToken(address);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect([ensureSessionToken(address), ensureSessionToken(address)]).toEqual([token, token]);
    expectMode(address.tokenFile, 0o600);
    expect(fs.readdirSync(path.join(root, 'sessions'))).toEqual(['bento.sock.token']);
  });

  it('cada pasta tem o seu pipe; a caixa do caminho não conta e o nome não mostra a pasta', () => {
    root = os.tmpdir() + path.sep + 'nao-existe';
    const [one, same, other] = ['Um', 'uM', 'dois'].map((name) => sessionAddressOf(path.join(root, name)).pipe);
    expect(one).toBe(same);
    expect(one).not.toBe(other);
    expect(one).toMatch(/^\\\\\.\\pipe\\bento-pty-[0-9a-f]{24}$/);
  });
});
