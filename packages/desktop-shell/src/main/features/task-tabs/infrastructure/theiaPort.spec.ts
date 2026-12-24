import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectMode } from '@bento/test-support';
import { pickTheiaPort } from './theiaPort';

let dir = '';
let portFile = '';
const servers: net.Server[] = [];

function occupy(port: number): Promise<void> {
  return new Promise((resolve) => {
    const server = net.createServer();
    servers.push(server);
    server.listen(port, '127.0.0.1', () => resolve());
  });
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-theia-port-'));
  portFile = path.join(dir, 'config', 'theia-port.json');
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('pickTheiaPort (porta preferida do Theia)', () => {
  it('sem porta gravada, sorteia uma livre e grava (0600) para as próximas aberturas', async () => {
    const first = await pickTheiaPort(portFile);
    expect(first.source).toBe('new');
    expect(JSON.parse(await fs.readFile(portFile, 'utf-8'))).toEqual({ version: 1, port: first.port });
    expectMode(portFile, 0o600);
    // Próxima abertura: a mesma porta (mesma origem = cache do bundle.js e layout do Theia).
    expect(await pickTheiaPort(portFile)).toEqual({ port: first.port, source: 'preferred' });
  });

  it('porta gravada ocupada: sorteia outra e grava a nova', async () => {
    const { port } = await pickTheiaPort(portFile);
    await occupy(port);
    const next = await pickTheiaPort(portFile);
    expect(next.source).toBe('new');
    expect(next.port).not.toBe(port);
    expect(JSON.parse(await fs.readFile(portFile, 'utf-8')).port).toBe(next.port);
  });

  it('arquivo corrompido ou porta fora da faixa: segue com uma porta nova', async () => {
    await fs.mkdir(path.dirname(portFile), { recursive: true });
    await fs.writeFile(portFile, '{"port": 80}');
    expect((await pickTheiaPort(portFile)).source).toBe('new');
    await fs.writeFile(portFile, 'não é json');
    expect((await pickTheiaPort(portFile)).source).toBe('new');
  });
});
