import fs from 'node:fs';
import http from 'node:http';
import { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectMode, findTestChromium, testProcessTrees } from '@bento/test-support';
import { HeadlessBrowserProcess } from '../../browser-preview/infrastructure/HeadlessBrowserProcess';
import { FlowRecorder } from './FlowRecorder';
import { FlowRunner } from './FlowRunner';
import { FlowStore } from './FlowStore';

const binary = await findTestChromium();
const pwTest = require.resolve('playwright/test', { paths: [path.dirname(require.resolve('@playwright/mcp/package.json'))] });
const PAGE = `<!doctype html><title>login</title><input aria-label="Email"><button onclick="document.title='ok:'+document.querySelector('input').value">Entrar</button>`;

// Chromium headless de verdade (sem janela): grava passos como o hook faria e repete sem IA.
describe.skipIf(!binary)('fluxo salvo repetido no navegador da aba', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-flow-'));
  const workspace = path.join(root, 'ws');
  let browser: HeadlessBrowserProcess;
  let endpoint = '';
  let url = '';
  let server: http.Server;
  const recorder = new FlowRecorder();
  const store = new FlowStore({
    recorder,
    runner: new FlowRunner({ runtimeDirectory: path.join(root, 'mcp'), playwrightCorePath: require.resolve('playwright-core'), playwrightTestPath: pwTest, node: { command: 'node', env: {} } }),
    endpointFor: async () => endpoint
  });

  beforeAll(async () => {
    fs.mkdirSync(workspace);
    server = http.createServer((_req, res) => res.end(PAGE));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    browser = new HeadlessBrowserProcess({ processes: testProcessTrees, binary: binary ?? '', port: 0, profileDir: path.join(root, 'profile') });
    endpoint = (await browser.start(() => undefined)).httpUrl;
  }, 30_000);

  afterAll(async () => {
    await browser.stop();
    server.close();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('salva os passos gravados e repete: ok, com o resultado na página', async () => {
    recorder.append('t', { tool: 'browser_navigate', code: `await page.goto('${url}');` });
    recorder.append('t', { tool: 'browser_click', code: 'await page.getByRole("button", { name: "Nada" }).click();' });
    recorder.append('t', { tool: 'browser_type', code: "await page.getByRole('textbox', { name: 'Email' }).fill('a@b.c');" });
    recorder.append('t', { tool: 'browser_click', code: "await page.getByRole('button', { name: 'Entrar' }).click();\nawait page.waitForFunction(() => document.title === 'ok:a@b.c');" });
    // O passo 2 foi uma tentativa errada durante a exploração: sai do fluxo.
    const checks = [{ text_visible: 'Entrar' }, { text_hidden: 'Erro' }, { url_contains: '127.0.0.1' }];
    expect(await store.save('t', { workspaceDirectory: workspace, name: 'login', drop: [2], checks })).toEqual({
      file: '.bento/fluxos/login.flow.js',
      steps: 6,
      verified: true,
      params: [],
      secrets: []
    });
    expectMode(path.join(workspace, '.bento', 'fluxos', 'login.flow.js'), 0o600);
    expect(fs.readFileSync(path.join(workspace, '.bento', '.gitignore'), 'utf8')).toBe('*\n');
    expect(recorder.recorded('t')).toEqual([]);
    expect(await store.list(workspace)).toEqual(['login']);
    const result = await store.run('t', workspace, 'login');
    expect(result).toMatchObject({ ok: true, steps: 6, url });
    expect(result).not.toHaveProperty('warning');
  }, 60_000);

  it('asserção pega o "ok" que mentiria; sem asserção, ok vem com aviso; passo browser_verify_* gravado roda', async () => {
    recorder.append('t', { tool: 'browser_navigate', code: `await page.goto('${url}');` });
    await store.save('t', { workspaceDirectory: workspace, name: 'sem-check', drop: [], checks: [] });
    expect(await store.run('t', workspace, 'sem-check')).toMatchObject({ ok: true, warning: expect.stringContaining('sem asserção') });

    recorder.append('t', { tool: 'browser_navigate', code: `await page.goto('${url}');` });
    await store.save('t', { workspaceDirectory: workspace, name: 'mentiria', drop: [], checks: [{ text_visible: 'Painel do usuário' }] });
    expect(await store.run('t', workspace, 'mentiria')).toMatchObject({ ok: false, failedStep: 2, tool: 'verificação' });

    // Código como o Playwright MCP grava para browser_verify_text_visible.
    recorder.append('t', { tool: 'browser_navigate', code: `await page.goto('${url}');` });
    recorder.append('t', { tool: 'browser_verify_text_visible', code: "await expect(page.getByText('Entrar')).toBeVisible();" });
    expect(await store.save('t', { workspaceDirectory: workspace, name: 'gravado', drop: [], checks: [] })).toMatchObject({ verified: true });
    expect(await store.run('t', workspace, 'gravado')).toEqual(expect.objectContaining({ ok: true, steps: 2 }));
  }, 60_000);

  it('fluxo editado num programa que salva com CRLF roda os mesmos passos', async () => {
    const file = path.join(workspace, '.bento', 'fluxos', 'crlf.flow.js');
    fs.writeFileSync(file, `// passo 1 · browser_navigate\r\nawait page.goto('${url}');\r\n// passo 2 · verificação\r\nawait expect(page.getByText('Entrar')).toBeVisible();\r\n`);
    expect(await store.run('t', workspace, 'crlf')).toMatchObject({ ok: true, steps: 2 });
  }, 60_000);

  it('passo quebrado: diz qual, com o erro e um print na pasta da aba', async () => {
    const file = path.join(workspace, '.bento', 'fluxos', 'quebrado.flow.js');
    fs.writeFileSync(file, `// passo 1 · browser_navigate\nawait page.goto('${url}');\n// passo 2 · browser_click\nawait page.getByRole('button', { name: 'Sumiu' }).click({ timeout: 800 });\n`);
    const result = await store.run('t', workspace, 'quebrado');
    expect(result).toMatchObject({ ok: false, failedStep: 2, tool: 'browser_click', screenshot: '.bento/gravacoes/quebrado-falha.png' });
    expect(result.error).toMatch(/Timeout|Sumiu/);
    expect(fs.existsSync(path.join(workspace, '.bento', 'gravacoes', 'quebrado-falha.png'))).toBe(true);
    await expect(store.run('t', workspace, 'nao-existe')).rejects.toThrow('não existe');
  }, 60_000);
});
