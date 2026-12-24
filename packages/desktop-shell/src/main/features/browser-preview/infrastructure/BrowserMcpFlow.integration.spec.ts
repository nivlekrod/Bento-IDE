import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findTestChromium, testProcessTrees } from '@bento/test-support';
import { IdeMcpRuntime } from '../../ide-mcp';
import { BrowserPreviewRegistry } from './BrowserPreviewRegistry';

const binary = await findTestChromium();
// Roda o @playwright/mcp de verdade (lento): só com BENTO_MCP_FLOW=1 (fora do check:all).
const enabled = Boolean(binary) && process.env.BENTO_MCP_FLOW === '1';
// Desligado, nada é criado em disco (o describe pulado não roda o afterAll que apagaria a pasta).
const root = enabled ? fs.mkdtempSync(path.join(os.tmpdir(), 'bento-flow-')) : path.join(os.tmpdir(), 'bento-flow-desligado');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface McpServerConfig {
  readonly command: string;
  readonly args: string[];
}

function startMcp(server: McpServerConfig) {
  const child: ChildProcess = spawn(server.command, server.args, { stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map<number, (message: Record<string, unknown>) => void>();
  let buffer = '';
  let id = 0;
  child.stdout?.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();
    let index = buffer.indexOf('\n');
    while (index >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      try {
        const message = JSON.parse(line) as { id?: number };
        if (message.id !== undefined) {
          pending.get(message.id)?.(message);
        }
      } catch {
        // linha que não é JSON-RPC
      }
      index = buffer.indexOf('\n');
    }
  });
  const call = (method: string, params: unknown) =>
    new Promise<Record<string, unknown>>((resolve) => {
      id += 1;
      pending.set(id, resolve);
      child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  const notify = (method: string) => child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
  return { child, call, notify };
}

// Caminho completo, sem janela: config gerada pelo Bento → MCP do Playwright → navegador da aba → quadros.
describe.skipIf(!enabled)('fluxo Claude → bento-browser → painel', () => {
  const frames: Array<string | null> = [];
  const registry = new BrowserPreviewRegistry({
    processes: testProcessTrees,
    findBinary: async () => binary,
    profileRoot: path.join(root, 'profiles'),
    resolvePortOffset: async () => 1960,
    emitState: () => undefined,
    emitFrame: (_tabId, frame) => frames.push(frame.url)
  });
  const runtime = new IdeMcpRuntime({
    directory: path.join(root, 'mcp'),
    bridge: { call: async () => null },
    resolveTab: async () => null,
    fileOrigin: { describe: async () => 'x' },
    resources: { forTab: () => Promise.reject(new Error('sem recursos')) },
    recordings: { toGif: () => Promise.reject(new Error('sem gif')), addFlow: () => Promise.reject(new Error('sem quadro')) }
  });

  afterAll(async () => {
    await registry.stopAll();
    registry.killAllNow();
    await runtime.stop();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('o MCP da config da aba navega e clica; o painel recebe os quadros', async () => {
    // Como no Bento: o MCP recebe a porta fixa do proxy; o navegador já está de pé para a transmissão.
    await registry.ensure('tab1');
    const endpoint = await registry.reserve('tab1');
    const configFile = await runtime.writeConfigForTab('tab1', endpoint);
    const config = JSON.parse(fs.readFileSync(configFile, 'utf8')) as { mcpServers: Record<string, McpServerConfig> };
    const server = config.mcpServers['bento-browser'];
    expect(server).toBeDefined();
    await registry.watch('tab1', { width: 640, height: 480 });

    const mcp = startMcp(server as McpServerConfig);
    await mcp.call('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'bento-test', version: '0' } });
    mcp.notify('notifications/initialized');
    const page = 'data:text/html,<title>bento</title><button onclick="document.title=\'ok\'">Ir</button>';
    await mcp.call('tools/call', { name: 'browser_navigate', arguments: { url: page } });
    const snapshot = JSON.stringify(await mcp.call('tools/call', { name: 'browser_snapshot', arguments: {} }));
    const ref = /ref=(e\d+)/.exec(snapshot)?.[1] ?? '';
    await mcp.call('tools/call', { name: 'browser_click', arguments: { element: 'Ir', target: ref, ref } });
    const title = JSON.stringify(await mcp.call('tools/call', { name: 'browser_evaluate', arguments: { function: '() => document.title' } }));
    await sleep(500);
    mcp.child.kill();

    expect(title).toContain('ok');
    expect(frames.some((url) => url?.startsWith('data:text/html'))).toBe(true);
    expect(registry.state('tab1').url).toContain('data:text/html');
  }, 120_000);
});
