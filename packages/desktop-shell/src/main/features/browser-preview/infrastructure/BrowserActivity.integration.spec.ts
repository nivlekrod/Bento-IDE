import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findTestChromium, testProcessTrees } from '@bento/test-support';
import { BrowserPreviewRegistry } from './BrowserPreviewRegistry';
import { CdpConnection } from './CdpConnection';

const binary = await findTestChromium();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-activity-'));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !check(); i++) {
    await sleep(100);
  }
}

// Chromium headless de verdade (sem janela): a bolinha do globo nasce de eventos CDP reais.
describe.skipIf(!binary)('atividade do navegador da aba (bolinha do globo)', () => {
  const events: Array<{ tabId: string; unseen: boolean }> = [];
  const registry = new BrowserPreviewRegistry({
    processes: testProcessTrees,
    findBinary: async () => binary,
    profileRoot: root,
    resolvePortOffset: async () => 1945,
    emitState: () => undefined,
    emitFrame: () => undefined,
    emitActivity: (tabId, unseen) => events.push({ tabId, unseen })
  });

  afterAll(async () => {
    await registry.stopAll();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('página aberta por outro cliente (o Claude) sem a aba Navegador: avisa; com a aba aberta: não', async () => {
    const endpoint = await registry.ensure('tab1');
    await sleep(300);
    expect(events).toEqual([]);

    const version = (await (await fetch(`${endpoint}/json/version`)).json()) as { webSocketDebuggerUrl: string };
    const claude = await CdpConnection.open(version.webSocketDebuggerUrl);
    await claude.send('Target.createTarget', { url: 'data:text/html,<h1>oi</h1>' });
    await waitFor(() => events.some((event) => event.unseen));
    expect(events).toContainEqual({ tabId: 'tab1', unseen: true });

    await registry.watch('tab1', { width: 640, height: 480 });
    expect(events.at(-1)).toEqual({ tabId: 'tab1', unseen: false });
    const before = events.length;
    await claude.send('Target.createTarget', { url: 'data:text/html,<h1>dois</h1>' });
    await sleep(500);
    expect(events.slice(before).some((event) => event.unseen)).toBe(false);
    claude.close();

    await registry.stop('tab1');
    expect(registry.state('tab1').status).toBe('stopped');
  }, 30_000);
});

describe('navegador desligado na tela Ferramentas', () => {
  it('não sobe Chromium e explica onde ligar', async () => {
    let started = false;
    const registry = new BrowserPreviewRegistry({
      processes: testProcessTrees,
      findBinary: async () => {
        started = true;
        return binary;
      },
      profileRoot: root,
      resolvePortOffset: async () => 1945,
      emitState: () => undefined,
      emitFrame: () => undefined,
      isEnabled: async () => false
    });
    await expect(registry.ensure('tab2')).rejects.toThrow('Ferramentas');
    expect(started).toBe(false);
    expect(registry.state('tab2').status).toBe('stopped');
  });
});
