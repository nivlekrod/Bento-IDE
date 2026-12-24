import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectMode } from '@bento/test-support';
import { HeadlessBrowserProcess } from '../../browser-preview/infrastructure/HeadlessBrowserProcess';
import { findChromiumBinary } from '../../browser-preview/infrastructure/ChromiumLocator';
import { FlowRecorder } from './FlowRecorder';
import { FlowRunner } from './FlowRunner';
import { FlowStore } from './FlowStore';
import { SessionStore } from './SessionStore';

const binary = await findChromiumBinary();
const pwTest = require.resolve('playwright/test', { paths: [path.dirname(require.resolve('@playwright/mcp/package.json'))] });
const SENHA = 'S3nha-QA!';
const LOGIN_PAGE =
  '<!doctype html><input aria-label="Email"><input aria-label="Senha" type="password"><button onclick="entrar()">Entrar</button><script>' +
  "async function entrar(){const v=(n)=>document.querySelector('[aria-label='+n+']').value;" +
  "const r=await fetch('/api/login',{method:'POST',body:JSON.stringify({email:v('Email'),senha:v('Senha')})});" +
  "if(r.ok){localStorage.setItem('papel','autora');location.href='/painel'}else{document.body.append('Erro')}}</script>";
const PANEL = "<!doctype html><script>document.write('<h1>Painel '+(localStorage.getItem('papel')||'?')+'</h1>')</script>";

// Chromium headless de verdade e backend local de verdade: login com cookie + localStorage.
describe.skipIf(!binary)('perfis de sessão e fluxos com parâmetros e segredos', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-session-'));
  const workspace = path.join(root, 'ws');
  const valid = new Set<string>();
  let browser: HeadlessBrowserProcess;
  let endpoint = '';
  let url = '';
  let server: http.Server;
  const recorder = new FlowRecorder();
  const runner = new FlowRunner({ runtimeDirectory: path.join(root, 'mcp'), playwrightCorePath: require.resolve('playwright-core'), playwrightTestPath: pwTest, node: { command: 'node', env: {} } });
  const flows = new FlowStore({ recorder, runner, endpointFor: async () => endpoint });
  const sessions = new SessionStore({ runner, flows, endpointFor: async () => endpoint });

  function handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (req.url === '/api/login') {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        const ok = (JSON.parse(body) as { senha: string }).senha === SENHA;
        const sid = randomUUID();
        valid.add(sid);
        res.writeHead(ok ? 200 : 401, ok ? { 'set-cookie': `sid=${sid}; Path=/; Max-Age=3600` } : {}).end();
      });
      return;
    }
    const sid = /sid=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
    res.end(req.url === '/login' ? LOGIN_PAGE : valid.has(sid) ? PANEL : '<!doctype html><h1>Entrar</h1>');
  }

  /** Lê (e, se pedido, limpa) o navegador da aba por fora, como a pessoa faria. */
  async function inspect(options: { clear?: boolean; goto?: string } = {}): Promise<string> {
    const cdp = await chromium.connectOverCDP(endpoint);
    const context = cdp.contexts()[0]!;
    const page = context.pages().at(-1)!;
    if (options.clear) {
      await context.clearCookies();
      await page.evaluate(() => localStorage.clear());
    }
    if (options.goto) {
      await page.goto(options.goto);
    }
    const text = await page.locator('body').innerText();
    await cdp.close();
    return text;
  }

  function recordLogin(email: string): void {
    recorder.append('t', { tool: 'browser_navigate', code: `await page.goto('${url}login');` });
    recorder.append('t', { tool: 'browser_type', code: `await page.getByRole('textbox', { name: 'Email' }).fill('${email}');` });
    recorder.append('t', { tool: 'browser_type', code: `await page.getByLabel('Senha').fill("${SENHA}");` });
    recorder.append('t', { tool: 'browser_click', code: "await page.getByRole('button', { name: 'Entrar' }).click();\nawait page.waitForURL('**/painel');" });
  }

  beforeAll(async () => {
    fs.mkdirSync(path.join(workspace, '.bento'), { recursive: true });
    fs.writeFileSync(path.join(workspace, '.bento', 'segredos.env'), `SENHA_QA=${SENHA}\n`);
    server = http.createServer(handle);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    browser = new HeadlessBrowserProcess({ binary: binary ?? '', port: 0, profileDir: path.join(root, 'profile') });
    endpoint = (await browser.start(() => undefined)).httpUrl;
  }, 30_000);

  afterAll(async () => {
    await browser.stop();
    server.close();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('parâmetro e segredo: nada de senha no arquivo nem nas respostas; parâmetro faltando tem nome', async () => {
    recordLogin('ana@x.dev');
    const saved = await flows.save('t', { workspaceDirectory: workspace, name: 'login-param', drop: [], checks: [{ text_visible: 'Painel autora' }], params: { email: 'ana@x.dev' } });
    expect(saved).toMatchObject({ params: ['email'], secrets: ['SENHA_QA'], verified: true });
    const source = fs.readFileSync(path.join(workspace, '.bento', 'fluxos', 'login-param.flow.js'), 'utf8');
    expect(source).toContain('.fill(params.email)');
    expect(source).toContain('.fill(secrets.SENHA_QA)');
    expect(source).not.toContain(SENHA);
    expect(source).not.toContain('ana@x.dev');
    await expect(flows.run('t', workspace, 'login-param')).rejects.toThrow('Falta o parâmetro email');
    const result = await flows.run('t', workspace, 'login-param', { email: 'bia@x.dev' });
    expect(result).toMatchObject({ ok: true, url: `${url}painel` });
    expect(JSON.stringify(result)).not.toContain(SENHA);
  }, 60_000);

  it('segredo dentro de outro texto não é salvo; erro do passo volta sem o valor', async () => {
    recorder.append('t', { tool: 'browser_navigate', code: `await page.goto('${url}login?s=${SENHA}');` });
    await expect(flows.save('t', { workspaceDirectory: workspace, name: 'vaza', drop: [], checks: [] })).rejects.toThrow('segredo SENHA_QA');
    expect(fs.existsSync(path.join(workspace, '.bento', 'fluxos', 'vaza.flow.js'))).toBe(false);
    recorder.clear('t');
    fs.writeFileSync(path.join(workspace, '.bento', 'fluxos', 'erro.flow.js'), "// passo 1 · x\nthrow new Error('senha ' + secrets.SENHA_QA + ' recusada');\n");
    const result = await flows.run('t', workspace, 'erro');
    expect(result).toMatchObject({ ok: false, failedStep: 1, error: 'senha <segredo:SENHA_QA> recusada' });
    fs.writeFileSync(path.join(workspace, '.bento', 'fluxos', 'sem-segredo.flow.js'), '// passo 1 · x\nawait page.fill("x", secrets.NAO_TEM);\n');
    await expect(flows.run('t', workspace, 'sem-segredo')).rejects.toThrow('Falta o segredo NAO_TEM');
  }, 60_000);

  it('save_session → limpa → use_session restaura; vencida + login_flow renova sozinho', async () => {
    fs.appendFileSync(path.join(workspace, '.bento', 'segredos.env'), 'EMAIL_QA=qa@x.dev\n');
    recordLogin('qa@x.dev');
    expect(await flows.save('t', { workspaceDirectory: workspace, name: 'login-qa', drop: [], checks: [] })).toMatchObject({ params: [], secrets: ['EMAIL_QA', 'SENHA_QA'] });
    expect(await flows.run('t', workspace, 'login-qa')).toMatchObject({ ok: true });
    const request = { profile: 'qa.autora', check: { text_visible: 'Painel autora' }, loginFlow: 'login-qa' };
    expect(await sessions.save('t', workspace, request)).toEqual({ profile: 'qa.autora', file: '.bento/sessoes/qa.autora.json', cookies: 1, origins: 1 });
    const file = path.join(workspace, '.bento', 'sessoes', 'qa.autora.json');
    expectMode(file, 0o600);
    expectMode(path.dirname(file), 0o700);
    expect(fs.readFileSync(`${file.slice(0, -5)}.meta.json`, 'utf8')).toContain('"login_flow":"login-qa"');

    expect(await inspect({ clear: true, goto: `${url}painel` })).toBe('Entrar');
    expect(await sessions.use('t', workspace, { profile: 'qa.autora' })).toEqual({ profile: 'qa.autora', restored: true, renewed: false, ok: true });
    expect(await inspect()).toBe('Painel autora');

    // O servidor esquece as sessões: a restaurada não vale mais e o Bento refaz o login pelo fluxo salvo.
    const before = fs.readFileSync(file, 'utf8');
    valid.clear();
    const renewed = await sessions.use('t', workspace, { profile: 'qa.autora' });
    expect(renewed).toEqual({ profile: 'qa.autora', restored: true, renewed: true, ok: true });
    expect(fs.readFileSync(file, 'utf8')).not.toBe(before);
    expect(JSON.stringify(renewed)).not.toMatch(/sid|S3nha/);
    expect(await inspect()).toBe('Painel autora');
  }, 90_000);

  it('vencida sem login_flow: ok false com o motivo; perfil inexistente: erro claro', async () => {
    await sessions.save('t', workspace, { profile: 'sem-login', check: { text_visible: 'Painel' } });
    valid.clear();
    expect(await sessions.use('t', workspace, { profile: 'sem-login' })).toMatchObject({ restored: true, renewed: false, ok: false, reason: expect.stringContaining('sem login_flow') });
    await expect(sessions.use('t', workspace, { profile: 'nao-existe' })).rejects.toThrow('não existe');
  }, 60_000);
});
