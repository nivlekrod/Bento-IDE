import fs from 'node:fs';
import http from 'node:http';
import { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { findTestChromium, testProcessTrees } from '@bento/test-support';
import { HeadlessBrowserProcess } from '../../browser-preview/infrastructure/HeadlessBrowserProcess';
import { BROWSER_CONTROL_TOOLS } from '../../ide-mcp/application/tools/BrowserControlTools';
import { PAGE_TOOLS, type PageGateway } from '../../ide-mcp/application/tools/PageTools';
import { type ToolContext } from '../../ide-mcp/application/ToolTypes';
import { PageProbe } from './PageProbe';

const binary = await findTestChromium();

// Os três casos do relatório de QA: botão que só responde depois da animação, botão coberto por uma
// camada transparente, botão normal; e um com animação sem fim. A animação de 6 s precisa durar mais que abrir
// o Node (mais de 1 s no CI do Windows) e os 2 s do clique normal: acabando antes, o caso testado é outro.
const PAGE = `<!doctype html><title>t</title>
<style>
@keyframes slide { from { transform: translateX(0) } to { transform: translateX(200px) } }
@keyframes wobble { from { transform: translateX(0) } to { transform: translateX(6px) } }
#anim { animation: slide 6s linear forwards }
#spin { animation: wobble .3s linear infinite alternate }
#wrap { position: relative; width: 220px; height: 40px }
#overlay { position: absolute; inset: 0 }
</style>
<button onclick="document.title += ' normal'">Normal</button>
<div><button id="anim" onclick="if (ready) document.title += ' anim'">Animado</button></div>
<div id="wrap"><button onclick="document.title += ' coberto'">Coberto</button><div id="overlay" class="camada vazia"></div></div>
<button id="spin" onclick="document.title += ' spin'">Girando</button>
<script>var ready = false; document.getElementById('anim').addEventListener('animationend', () => { ready = true; });</script>`;

describe.skipIf(!binary)('click_smart e prepare_recording no navegador da aba (Chromium real, sem janela)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-page-'));
  const probe = new PageProbe({ runtimeDirectory: path.join(root, 'mcp'), playwrightCorePath: require.resolve('playwright-core'), node: { command: 'node', env: {} } });
  let chrome: HeadlessBrowserProcess;
  let server: http.Server;
  let browser: Browser;
  let page: Page;
  let url = '';
  let endpoint = '';
  const gateway: PageGateway = {
    click: (_tab, request) => probe.click(endpoint, request),
    viewport: () => probe.viewport(endpoint),
    scroll: (_tab, request) => probe.scroll(endpoint, request),
    here: () => Promise.reject(new Error('fora do teste')),
    close: async () => undefined
  };
  const context = { tabId: 't', workspaceDirectory: root, projectDirectory: root, page: gateway } as unknown as ToolContext;

  async function tool(name: string, args: unknown): Promise<Record<string, unknown>> {
    const found = [...PAGE_TOOLS, ...BROWSER_CONTROL_TOOLS].find((item) => item.name === name);
    return JSON.parse(await found!.run(args, context)) as Record<string, unknown>;
  }

  beforeAll(async () => {
    server = http.createServer((_req, res) => res.end(PAGE));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    chrome = new HeadlessBrowserProcess({ processes: testProcessTrees, binary: binary ?? '', port: 0, profileDir: path.join(root, 'profile') });
    endpoint = (await chrome.start(() => undefined)).httpUrl;
    browser = await chromium.connectOverCDP(endpoint);
    page = browser.contexts()[0]!.pages().at(-1)!;
  }, 30_000);

  beforeEach(async () => {
    await page.goto(url);
  });

  afterAll(async () => {
    await browser.close().catch(() => undefined);
    await chrome.stop();
    server.close();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('scroll_page rola até o fim, volta ao topo e acha um texto', async () => {
    await page.evaluate(() => document.body.appendChild(Object.assign(document.createElement('div'), { style: 'height:4000px' })));
    expect(await tool('scroll_page', { to: 'bottom' })).toMatchObject({ atBottom: true, container: 'page', url });
    expect(await tool('scroll_page', { to: 'top' })).toMatchObject({ scrollY: 0, atBottom: false });
    expect(await tool('scroll_page', { text: 'Não existe em lugar nenhum' })).toMatchObject({ found: false });
  }, 30_000);

  it('botão normal: clique normal', async () => {
    expect(await tool('click_smart', { role: 'button', name: 'Normal' })).toEqual({ clicked: true, method: 'normal', url });
    expect(await page.title()).toBe('t normal');
  }, 30_000);

  it('botão animando: espera a animação e clica de verdade (o clique pega)', async () => {
    // Recomeça a animação agora: carregada no início, ela podia acabar antes (máquina carregada).
    await page.evaluate(() => {
      const button = document.getElementById('anim') as HTMLElement;
      (window as unknown as { ready: boolean }).ready = false;
      button.style.animation = 'none';
      void button.offsetWidth;
      button.style.animation = '';
    });
    const result = await tool('click_smart', { role: 'button', name: 'Animado' });
    expect(result).toMatchObject({ clicked: true, method: 'after-wait', animating: 'slide' });
    expect(await page.title()).toBe('t anim');
  }, 30_000);

  it('botão coberto por camada transparente: clique por DOM, dizendo o que está por cima', async () => {
    const result = await tool('click_smart', { text: 'Coberto' });
    expect(result).toMatchObject({ clicked: true, method: 'dom', covering: 'div#overlay.camada.vazia (transparente)' });
    expect(result['reason']).toContain('um usuário real talvez não conseguisse clicar');
    expect(await page.title()).toBe('t coberto');
  }, 30_000);

  it('mode real nunca clica por DOM; mode dom clica direto', async () => {
    expect(await tool('click_smart', { text: 'Coberto', mode: 'real' })).toMatchObject({ clicked: false, covering: 'div#overlay.camada.vazia (transparente)' });
    expect(await page.title()).toBe('t');
    expect(await tool('click_smart', { selector: '#wrap button', mode: 'dom' })).toMatchObject({ clicked: true, method: 'dom' });
    expect(await page.title()).toBe('t coberto');
  }, 30_000);

  it('animação sem fim: clique real sem esperar parar', async () => {
    expect(await tool('click_smart', { role: 'button', name: 'Girando' })).toMatchObject({ clicked: true, method: 'forced', animating: 'wobble (infinita)' });
    expect(await page.title()).toBe('t spin');
  }, 30_000);

  it('alvo que não existe ou ambíguo: não clica e diz quantos batem', async () => {
    expect(await tool('click_smart', { role: 'button', name: 'Sumiu' })).toMatchObject({ clicked: false, matches: 0 });
    expect(await tool('click_smart', { role: 'button' })).toMatchObject({ clicked: false, matches: 4 });
  }, 30_000);

  it('prepare_recording: tamanho exato da janela; janela minúscula e várias abas viram aviso', async () => {
    const real = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    expect(await tool('prepare_recording', {})).toMatchObject({ size: real, pages: 1, url, warnings: [] });
    await page.setViewportSize({ width: 320, height: 240 });
    const extra = await browser.contexts()[0]!.newPage();
    // A aba ativa é a mais nova da lista do CDP; a ordem não é garantida aqui, então só o total é conferido.
    const result = await tool('prepare_recording', {});
    expect(result['pages']).toBe(2);
    expect(result['warnings']).toContainEqual(expect.stringContaining('2 abas abertas'));
    await extra.close();
    expect(await tool('prepare_recording', {})).toMatchObject({ size: { width: 320, height: 240 }, pages: 1, warnings: [expect.stringContaining('Janela pequena demais (320x240)')] });
  }, 30_000);
});
