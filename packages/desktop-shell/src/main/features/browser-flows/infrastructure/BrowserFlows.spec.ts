import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { IdeMcpRuntime } from '../../ide-mcp';
import { testClaudeHooks } from '@bento/test-support';
import { browserToolHookEntries } from '../../command-mirror';
import { BrowserToolTap } from './BrowserToolTap';
import { FlowRecorder } from './FlowRecorder';
import { checkCode, hasVerification } from './flowChecks';
import { flowSource } from './FlowStore';
import { extractPlaywrightCode } from './PlaywrightCode';

/** Formato real de `tool_response` de uma ferramenta MCP no hook (capturado de um Claude Code de verdade). */
const clickResponse = [
  {
    type: 'text',
    text:
      "### Ran Playwright code\n```js\nawait page.locator('role=button[name=\"Entrar\"]').click();\n```\n### Page\n- Page URL: http://127.0.0.1:38517/page.html\n" +
      '### Snapshot\n- [Snapshot](.playwright-mcp/page.yml)'
  }
];

function hook(tool: string, response: unknown) {
  return { hook_event_name: 'PostToolUse', session_id: 's', tool_name: `mcp__bento-browser__${tool}`, tool_input: {}, tool_response: response };
}

describe('captura dos passos do bento-browser', () => {
  it('tira o código do passo da resposta; leitura de página não tem código', () => {
    expect(extractPlaywrightCode(clickResponse)).toEqual(["await page.locator('role=button[name=\"Entrar\"]').click();"]);
    expect(extractPlaywrightCode([{ type: 'text', text: '### Page\n- Page URL: x' }])).toEqual([]);
    expect(extractPlaywrightCode({ content: clickResponse })).toHaveLength(1);
  });

  it('o hook mede cada ferramenta e grava só os passos com código, por aba', () => {
    const recorder = new FlowRecorder();
    const sizes: Array<[string, string, number | undefined]> = [];
    const tap = new BrowserToolTap(recorder, { record: (tab, name, bytes) => sizes.push([tab, name, bytes]) });
    tap.handle('t1', hook('browser_snapshot', [{ type: 'text', text: '- button "Entrar"' }]));
    tap.handle('t1', hook('browser_click', clickResponse));
    tap.handle('t2', hook('browser_navigate', [{ type: 'text', text: "### Ran Playwright code\n```js\nawait page.goto('http://x/');\n```" }]));
    tap.handle('t1', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_response: { stdout: 'x' } });
    tap.handle('t1', 'lixo');
    expect(sizes.map(([tab, name]) => `${tab}:${name}`)).toEqual(['t1:browser_snapshot', 't1:browser_click', 't2:browser_navigate']);
    expect(sizes[1]?.[2]).toBe(JSON.stringify(clickResponse).length);
    expect(recorder.recorded('t1')).toEqual([{ tool: 'browser_click', code: "await page.locator('role=button[name=\"Entrar\"]').click();" }]);
    expect(recorder.recorded('t2')).toHaveLength(1);
  });

  it('arquivo do fluxo: um marcador por passo, na ordem', () => {
    const source = flowSource('login', [{ tool: 'browser_navigate', code: "await page.goto('http://x/');" }, { tool: 'browser_click', code: 'await b();' }], new Date('2026-12-21T00:00:00Z'));
    expect(source).toContain('// passo 1 · browser_navigate\nawait page.goto');
    expect(source).toContain('// passo 2 · browser_click\nawait b();');
  });
});

describe('rota do hook do navegador', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-browser-hook-'));
  const received: Array<{ tabId: string; body: unknown }> = [];
  const runtime = new IdeMcpRuntime({
    directory: dir,
    bridge: { call: async () => null },
    resolveTab: async () => ({ workspaceDirectory: dir, projectDirectory: dir }),
    fileOrigin: { describe: async () => 'x' },
    resources: { forTab: () => Promise.reject(new Error('sem recursos')) },
    recordings: { toGif: () => Promise.reject(new Error('x')), addFlow: () => Promise.reject(new Error('x')) },
    browserHooks: (tabId, body) => received.push({ tabId, body })
  });
  afterAll(async () => {
    await runtime.stop();
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('204 vazio para o hook, que só olha ferramentas do bento-browser e nunca decide nada', async () => {
    const auth = await runtime.writeHookAuth('tab-1');
    const header = fs.readFileSync(auth.headerFile, 'utf8').trim().replace(/^Authorization: /, '');
    const reply = await fetch(auth.browserUrl, { method: 'POST', headers: { authorization: header }, body: JSON.stringify(hook('browser_click', clickResponse)) });
    expect(reply.status).toBe(204);
    expect(await reply.text()).toBe('');
    expect(received).toEqual([{ tabId: 'tab-1', body: hook('browser_click', clickResponse) }]);
    const entries = browserToolHookEntries(testClaudeHooks.notify(auth.browserUrl, auth.headerFile));
    expect(Object.keys(entries)).toEqual(['PostToolUse']);
    expect(entries['PostToolUse']?.[0]?.['matcher']).toBe('mcp__bento-browser__.*');
    expect(JSON.stringify(entries)).not.toMatch(/updatedInput|permissionDecision/);
  });
});

describe('asserções finais do fluxo', () => {
  it('texto entra como literal (aspas e código não escapam) e a URL vira regex escapada', () => {
    expect(checkCode({ text_visible: "Olá'); process.exit(1); ('" })).toBe(
      'await expect(page.getByText("Olá\'); process.exit(1); (\'").first()).toBeVisible();'
    );
    expect(checkCode({ url_contains: '/a.b?x=1' })).toBe('await expect(page).toHaveURL(new RegExp("/a\\\\.b\\\\?x=1"));');
    expect(checkCode({ text_hidden: 'Erro' })).toBe('await expect(page.getByText("Erro")).toHaveCount(0);');
  });

  it('reconhece fluxo que confere o resultado', () => {
    expect(hasVerification('// passo 1 · browser_navigate\nawait page.goto("x");')).toBe(false);
    expect(hasVerification('// passo 2 · verificação\nawait expect(page).toHaveURL(/x/);')).toBe(true);
    expect(hasVerification('// passo 2 · browser_verify_text_visible\nawait expect(page.getByText("a")).toBeVisible();')).toBe(true);
  });
});
