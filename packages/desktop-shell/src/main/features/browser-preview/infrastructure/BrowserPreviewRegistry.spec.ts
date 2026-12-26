import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { testProcessTrees } from '@bento/test-support';
import { BrowserPreviewRegistry } from './BrowserPreviewRegistry';

// Portas fixas só em 127.0.0.1, exclusivas deste arquivo (R12): 29310..29314. Sem Chromium.
// Abaixo de 32768: dali para cima o Linux dá a porta a qualquer programa, e o teste a achava ocupada.
const OTHER = 29_310;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-registry-'));
const STORED = 29_312;
const OLD = 29_314;

function connect(port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => resolve(socket));
    socket.once('error', reject);
  });
}

describe('BrowserPreviewRegistry: porta da aba e aviso de uso pela IA', () => {
  const connected: string[] = [];
  const registry = new BrowserPreviewRegistry({
    processes: testProcessTrees,
    findBinary: async () => '/bin/false',
    profileRoot: root,
    resolvePortOffset: async () => 2010,
    storedPort: async (tabId) => (tabId === 'viva' ? STORED : OTHER),
    livePorts: async (tabId) => (tabId === 'viva' ? [OLD, STORED] : []),
    emitState: () => undefined,
    emitFrame: () => undefined,
    onAgentConnect: (tabId) => connected.push(tabId)
  });

  afterAll(async () => {
    registry.killAllNow();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('restore abre a porta que o Claude vivo já conhece; reservas simultâneas não abrem 2 proxies', async () => {
    await registry.restore(['viva', 'outra']);
    const again = await Promise.all([registry.reserve('viva'), registry.reserve('viva')]);
    expect(again).toEqual([`http://127.0.0.1:${STORED}`, `http://127.0.0.1:${STORED}`]);
    const socket = await connect(STORED);
    socket.destroy();
  });

  it('conexão do MCP no proxy avisa que a IA está usando o navegador da aba', async () => {
    const socket = await connect(STORED);
    await new Promise((resolve) => socket.once('close', resolve));
    expect(connected).toContain('viva');
  });

  it('Claude vivo com porta antiga: a porta antiga também abre, ligada ao mesmo navegador, e fecha junto', async () => {
    connected.length = 0;
    const socket = await connect(OLD);
    await new Promise((resolve) => socket.once('close', resolve));
    expect(connected).toEqual(['viva']);
    await registry.remove('viva');
    await expect(connect(OLD)).rejects.toThrow(/ECONNREFUSED/);
    await expect(connect(STORED)).rejects.toThrow(/ECONNREFUSED/);
  });

  it('pedido no meio da parada espera ela acabar: o perfil é um só, e quem para ainda o está apagando', async () => {
    const states: string[] = [];
    const slow = new BrowserPreviewRegistry({
      processes: testProcessTrees,
      findBinary: async () => path.join(root, 'sem-navegador'),
      profileRoot: root,
      resolvePortOffset: async () => 2020,
      emitState: (state) => states.push(state.status),
      emitFrame: () => undefined
    });
    await expect(slow.ensure('parando')).rejects.toThrow(/ENOENT/);
    states.length = 0;
    const stopping = slow.stop('parando');
    await expect(slow.ensure('parando')).rejects.toThrow(/ENOENT/);
    await stopping;
    expect(states.slice(0, 2)).toEqual(['stopped', 'starting']);
  });
});
