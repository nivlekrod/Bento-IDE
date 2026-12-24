import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { findTestChromium, testProcessTrees } from '@bento/test-support';
import { BrowserPreviewRegistry } from './BrowserPreviewRegistry';
import { CdpConnection } from './CdpConnection';
import { ACTIVITY_NOTICE_MS } from './LazyCdpProxy';

const binary = await findTestChromium();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-recovery-'));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** O MCP do Claude: entra pela porta da aba e deixa uma única página aberta (como no uso real). */
async function agentWithSinglePage(endpoint: string, html: string): Promise<{ cdp: CdpConnection; targetId: string }> {
  const version = (await (await fetch(`${endpoint}/json/version`)).json()) as { webSocketDebuggerUrl: string };
  const cdp = await CdpConnection.open(version.webSocketDebuggerUrl);
  const { targetId } = (await cdp.send('Target.createTarget', { url: `data:text/html,<h1>${html}</h1>` })) as { targetId: string };
  const { targetInfos } = (await cdp.send('Target.getTargets')) as { targetInfos: Array<{ targetId: string; type: string }> };
  for (const target of targetInfos.filter((item) => item.type === 'page' && item.targetId !== targetId)) {
    await cdp.send('Target.closeTarget', { targetId: target.targetId });
  }
  await sleep(300);
  return { cdp, targetId };
}

// Chromium headless de verdade (sem janela), porta fixa 39300+2020.
describe.skipIf(!binary)('navegador da aba: o painel volta a mostrar a página', () => {
  const frames: string[] = [];
  const agentCalls: string[] = [];
  const registry = new BrowserPreviewRegistry({
    processes: testProcessTrees,
    findBinary: async () => binary,
    profileRoot: root,
    resolvePortOffset: async () => 2020,
    emitState: () => undefined,
    emitFrame: (_tabId, frame) => frames.push(frame.url ?? ''),
    onAgentConnect: (tabId) => agentCalls.push(tabId)
  });

  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await registry.stopAll();
    registry.killAllNow();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('uma falha ao começar a transmissão não deixa o painel sem imagem (antes ficava preso)', async () => {
    const endpoint = await registry.reserve('tab1');
    const agent = await agentWithSinglePage(endpoint, 'pagina-unica');
    const send = CdpConnection.prototype.send;
    let failed = false;
    vi.spyOn(CdpConnection.prototype, 'send').mockImplementation(function (this: CdpConnection, method, ...rest) {
      if (method === 'Page.startScreencast' && !failed) {
        failed = true;
        return Promise.reject(new Error('página carregando'));
      }
      return send.call(this, method, ...rest);
    });

    await registry.watch('tab1', { width: 400, height: 300 });
    for (let i = 0; i < 50 && !frames.some((url) => url.includes('pagina-unica')); i++) {
      await sleep(100);
    }

    expect(failed).toBe(true);
    expect(frames.some((url) => url.includes('pagina-unica'))).toBe(true);
    agent.cdp.close();
    await registry.unwatch('tab1');
  }, 30_000);

  it('página fechada antes de responder: o pedido falha na hora, em vez de esperar para sempre', async () => {
    const agent = await agentWithSinglePage(await registry.reserve('tab1'), 'vai-fechar');
    const { targetId } = (await agent.cdp.send('Target.createTarget', { url: 'about:blank' })) as { targetId: string };
    const { sessionId } = (await agent.cdp.send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId: string };
    const answer = agent.cdp.send('Runtime.evaluate', { expression: 'new Promise(() => {})', awaitPromise: true }, sessionId).then(
      () => 'respondeu',
      (error: Error) => error.message
    );
    await agent.cdp.send('Target.closeTarget', { targetId });
    expect(await Promise.race([answer, sleep(3000).then(() => 'sem resposta')])).toBe('A página foi fechada.');
    // Os pedidos das outras páginas e do navegador seguem normais.
    await expect(agent.cdp.send('Target.getTargets')).resolves.toHaveProperty('targetInfos');
    agent.cdp.close();
  }, 30_000);

  it('cada comando do Claude avisa a aba (abre o Navegador mesmo depois de fechado), no máximo 1 vez a cada 3 s', async () => {
    const endpoint = await registry.reserve('tab1');
    const agent = await agentWithSinglePage(endpoint, 'comandos');
    await sleep(ACTIVITY_NOTICE_MS + 100);
    agentCalls.length = 0;

    await agent.cdp.send('Target.getTargets');
    await agent.cdp.send('Target.getTargets');
    await sleep(50);
    expect(agentCalls).toEqual(['tab1']);

    await sleep(ACTIVITY_NOTICE_MS + 100);
    await agent.cdp.send('Target.getTargets');
    await sleep(50);
    expect(agentCalls).toEqual(['tab1', 'tab1']);
    agent.cdp.close();
  }, 30_000);
});
