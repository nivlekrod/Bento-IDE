import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findTestChromium, testProcessTrees } from '@bento/test-support';
import { BrowserPreviewRegistry } from './BrowserPreviewRegistry';
import { CdpConnection } from './CdpConnection';
import { HeadlessBrowserProcess } from './HeadlessBrowserProcess';
import { reapOrphanBrowsers } from './OrphanBrowserReaper';

const binary = await findTestChromium();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-browser-'));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// Todo navegador criado aqui é morto no afterAll, mesmo se um expect falhar no meio do it.
const created: Array<{ killAllNow(): void } | { killNow(): void }> = [];
function track<T extends { killAllNow(): void } | { killNow(): void }>(item: T): T {
  created.push(item);
  return item;
}

// Chromium headless de verdade: não abre janela nem pega foco.
describe.skipIf(!binary)('navegador da aba (Chromium headless real)', () => {
  const frames: string[] = [];
  const registry = new BrowserPreviewRegistry({
    processes: testProcessTrees,
    findBinary: async () => binary,
    profileRoot: root,
    resolvePortOffset: async () => 1980,
    emitState: () => undefined,
    emitFrame: (_tabId, frame) => frames.push(frame.url ?? '')
  });

  afterAll(async () => {
    await registry.stopAll();
    created.forEach((item) => ('killAllNow' in item ? item.killAllNow() : item.killNow()));
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('sobe, transmite a página aberta por outro cliente CDP e para limpando o perfil', async () => {
    const endpoint = await registry.ensure('tab1');
    expect(registry.state('tab1').status).toBe('running');
    await registry.watch('tab1', { width: 640, height: 480 });

    // "Playwright": outro cliente abre uma página.
    const version = (await (await fetch(`${endpoint}/json/version`)).json()) as { webSocketDebuggerUrl: string };
    const other = await CdpConnection.open(version.webSocketDebuggerUrl);
    await other.send('Target.createTarget', { url: 'data:text/html,<h1 style="font-size:80px">oi</h1>' });
    for (let i = 0; i < 100 && !frames.some((url) => url.startsWith('data:')); i++) {
      await sleep(100);
    }
    other.close();
    expect(frames.some((url) => url.startsWith('data:'))).toBe(true);

    await registry.stop('tab1');
    expect(registry.state('tab1').status).toBe('stopped');
    expect(fs.existsSync(path.join(root, 'tab1'))).toBe(false);
  }, 30_000);

  it('porta ocupada: erro claro, sem matar o outro processo', async () => {
    const port = 39300 + 1990;
    const squatter = track(new HeadlessBrowserProcess({ processes: testProcessTrees, binary: binary ?? '', port, profileDir: path.join(root, 'sq') }));
    await squatter.start(() => undefined);
    const clash = track(new BrowserPreviewRegistry({
      processes: testProcessTrees,
      findBinary: async () => binary,
      profileRoot: root,
      resolvePortOffset: async () => 1990,
      emitState: () => undefined,
      emitFrame: () => undefined
    }));
    await expect(clash.reserve('tab2')).rejects.toThrow('já está em uso');
    expect(clash.state('tab2').status).toBe('error');
    await squatter.stop();
  }, 30_000);

  it('Aba 2 de dois projetos (mesmo portOffset) recebe portas diferentes: um MCP não vê o navegador do outro', async () => {
    const shared = track(new BrowserPreviewRegistry({
      processes: testProcessTrees,
      findBinary: async () => binary ?? '/bin/false',
      profileRoot: root,
      resolvePortOffset: async () => 1950,
      emitState: () => undefined,
      emitFrame: () => undefined
    }));
    const boss = await shared.reserve('boss-aba-2');
    const flake = await shared.reserve('flake-aba-2');
    expect(boss).toBe(`http://127.0.0.1:${39300 + 1950}`);
    expect(flake).toBe(`http://127.0.0.1:${39300 + 1951}`);
    expect(await shared.reserve('flake-aba-2')).toBe(flake);
  });

  it('killAllNow (fechar o app) mata o navegador na hora; o perfil sai junto ou, se ainda preso, na abertura seguinte', async () => {
    const profiles = path.join(root, 'fechamento');
    const quick = track(new BrowserPreviewRegistry({
      processes: testProcessTrees,
      findBinary: async () => binary,
      profileRoot: profiles,
      resolvePortOffset: async () => 1970,
      emitState: () => undefined,
      emitFrame: () => undefined
    }));
    const endpoint = await quick.ensure('tab3');
    quick.killAllNow();
    await sleep(500);
    await expect(fetch(`${endpoint}/json/version`)).rejects.toThrow();
    // Com a máquina cheia o Windows segura arquivos do Chromium morto por até 3,5 s, e fechar o Bento não espera tanto.
    await reapOrphanBrowsers(profiles, testProcessTrees);
    expect(fs.readdirSync(profiles)).toEqual([]);
  }, 30_000);

  it('barra de endereço: navega a página atual e o painel recebe a nova URL', async () => {
    const seen: Array<string | null> = [];
    const nav = track(new BrowserPreviewRegistry({
      processes: testProcessTrees,
      findBinary: async () => binary,
      profileRoot: root,
      resolvePortOffset: async () => 1950,
      emitState: () => undefined,
      emitFrame: (_tabId, frame) => seen.push(frame.url)
    }));
    await nav.ensure('tab4');
    await nav.watch('tab4', { width: 640, height: 480 });
    await nav.navigate('tab4', 'data:text/html,<h1>endereco</h1>');
    for (let i = 0; i < 40 && !seen.some((url) => url?.includes('endereco')); i++) {
      await sleep(100);
    }
    expect(nav.state('tab4').url).toContain('endereco');
    await expect(nav.navigate('tab4', 'duas palavras')).rejects.toThrow('Endereço inválido');
    await nav.stopAll();
  }, 30_000);

  it('aba do editor: o viewport da página acompanha o tamanho pedido (responsivo)', async () => {
    const sized = track(new BrowserPreviewRegistry({
      processes: testProcessTrees,
      findBinary: async () => binary,
      profileRoot: root,
      resolvePortOffset: async () => 1940,
      emitState: () => undefined,
      emitFrame: () => undefined
    }));
    const endpoint = await sized.ensure('tab5');
    const version = (await (await fetch(`${endpoint}/json/version`)).json()) as { webSocketDebuggerUrl: string };
    const probe = await CdpConnection.open(version.webSocketDebuggerUrl);
    const viewport = async (): Promise<string> => {
      const { targetInfos } = (await probe.send('Target.getTargets')) as { targetInfos: Array<{ targetId: string; type: string }> };
      const page = targetInfos.find((target) => target.type === 'page');
      const { sessionId } = (await probe.send('Target.attachToTarget', { targetId: page?.targetId, flatten: true })) as {
        sessionId: string;
      };
      const evaluated = (await probe.send(
        'Runtime.evaluate',
        { expression: '`${innerWidth}x${innerHeight}`', returnByValue: true },
        sessionId
      )) as { result: { value: string } };
      await probe.send('Target.detachFromTarget', { sessionId });
      return evaluated.result.value;
    };

    // setWindowBounds responde antes do renderer aplicar o tamanho: espera o viewport chegar.
    const settled = async (expected: string): Promise<string> => {
      let value = await viewport();
      for (let i = 0; i < 20 && value !== expected; i++) {
        await sleep(100);
        value = await viewport();
      }
      return value;
    };
    await sized.watch('tab5', { width: 700, height: 500 });
    expect(await settled('700x500')).toBe('700x500');
    await sized.watch('tab5', { width: 1100, height: 640 });
    expect(await settled('1100x640')).toBe('1100x640');

    probe.close();
    await sized.stopAll();
  }, 30_000);
});
