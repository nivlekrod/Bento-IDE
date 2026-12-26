import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { findTestChromium, testProcessTrees } from '@bento/test-support';
import { BrowserPreviewRegistry } from './BrowserPreviewRegistry';
import { CdpConnection } from './CdpConnection';
import { usesProfileIn } from './OrphanBrowserReaper';

const binary = await findTestChromium();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-lazy-'));
const PORT = 39300 + 1920;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Quantos Chromium (processo principal, sem `--type=` dos filhos) têm perfil nesta pasta de teste. */
async function chromiumCount(): Promise<number> {
  const ours = usesProfileIn(root);
  return (await testProcessTrees.find((command) => ours(command) && !command.includes('--type='))).length;
}

// Chromium headless de verdade (sem janela), porta fixa 39300+1920.
describe.skipIf(!binary)('navegador sob demanda (proxy CDP)', () => {
  const states: string[] = [];
  const createRegistry = (idle?: { idleMs: number; checkEveryMs: number }) =>
    new BrowserPreviewRegistry({
      processes: testProcessTrees,
      findBinary: async () => binary,
      profileRoot: root,
      resolvePortOffset: async () => 1920,
      emitState: (state) => states.push(state.status),
      emitFrame: () => undefined,
      ...(idle ? { idle } : {})
    });
  const registry = createRegistry({ idleMs: 1500, checkEveryMs: 200 });
  // Contar processos no Windows leva mais de 1 s: com a ociosidade curta, o navegador pararia no meio do teste.
  const awake = createRegistry();
  const hasty = createRegistry({ idleMs: 1, checkEveryMs: 5 });

  afterAll(async () => {
    registry.killAllNow();
    awake.killAllNow();
    hasty.killAllNow();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('reservar não sobe o Chromium; a 1ª conexão sobe; o CDP passa pelo proxy; ocioso, ele para', async () => {
    expect(await registry.reserve('tab1')).toBe(`http://127.0.0.1:${PORT}`);
    expect(await registry.reserve('tab1')).toBe(`http://127.0.0.1:${PORT}`);
    expect(await chromiumCount()).toBe(0);
    expect(registry.state('tab1').status).toBe('stopped');

    const version = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()) as { webSocketDebuggerUrl: string };
    expect(registry.state('tab1').status).toBe('running');
    expect(new URL(version.webSocketDebuggerUrl).port).toBe(String(PORT));

    const cdp = await CdpConnection.open(version.webSocketDebuggerUrl);
    const created = (await cdp.send('Target.createTarget', { url: 'about:blank' })) as { targetId: string };
    expect(created.targetId).toBeTruthy();
    cdp.close();

    // Encerrar (até 3 s) e esperar o Windows soltar o perfil (até 5 s) contam como parte da parada.
    await vi.waitFor(() => expect(registry.state('tab1').status).toBe('stopped'), { timeout: 15_000, interval: 100 });
    await sleep(300);
    expect(await chromiumCount()).toBe(0);

    // O MCP reconecta: o Chromium sobe de novo pela mesma porta.
    expect((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok).toBe(true);
    expect(registry.state('tab1').status).toBe('running');

    await registry.remove('tab1');
    await expect(fetch(`http://127.0.0.1:${PORT}/json/version`)).rejects.toThrow();
    expect(await chromiumCount()).toBe(0);
  }, 30_000);

  it('conexões e ▶ ao mesmo tempo sobem um Chromium só', async () => {
    await awake.reserve('tab2');
    const [viaProxy, viaButton] = await Promise.all([fetch(`http://127.0.0.1:${PORT}/json/version`), awake.ensure('tab2'), awake.ensure('tab2')]);
    expect(viaProxy.ok && viaButton.startsWith('http://127.0.0.1:')).toBe(true);
    expect(await chromiumCount()).toBe(1);
    await sleep(500);
    expect(awake.state('tab2').status).toBe('running');
    expect((await fetch(`${viaButton}/json/version`)).ok).toBe(true);
    await awake.remove('tab2');
    expect(await chromiumCount()).toBe(0);
  }, 30_000);

  it('navegador que demora a abrir não é ocioso: a checagem não o para no meio da abertura', async () => {
    await hasty.reserve('tab3');
    await expect(hasty.ensure('tab3')).resolves.toMatch(/^http:/);
    await hasty.remove('tab3');
  }, 30_000);
});
