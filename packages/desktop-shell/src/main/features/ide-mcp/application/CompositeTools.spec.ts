import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleRpcMessage } from './McpProtocol';
import { type FlowsGateway, type LocalAppGateway, type SessionsGateway, type ToolContext } from './ToolTypes';

/** Ferramentas que fazem várias etapas numa chamada (menos idas e voltas do Claude). */
let root: string;
let responses: Record<string, unknown> = {};
const opened: string[] = [];
const gifs: string[] = [];
const flows: Array<{ title: string; steps: Array<{ label: string }> }> = [];

function context(localApp?: LocalAppGateway): ToolContext {
  return {
    tabId: 't',
    workspaceDirectory: root,
    projectDirectory: root,
    bridge: { call: async (_tab, method) => responses[method] ?? null },
    fileOrigin: { describe: async () => 'x' },
    resources: { forTab: () => Promise.reject(new Error('sem recursos')) },
    recordings: {
      toGif: async (video, output) => {
        gifs.push(`${video} -> ${output}`);
        return { frames: 4, bytes: 99 };
      },
      addFlow: async (_tabId, diagram) => {
        flows.push(diagram as unknown as (typeof flows)[number]);
        return { workspaceId: 'w', elements: 9 };
      }
    },
    settleMs: 0,
    ...(localApp ? { localApp } : {})
  };
}

async function tool(name: string, args: unknown, ctx = context()): Promise<{ json: Record<string, unknown>; text: string; isError: boolean }> {
  const reply = await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, ctx);
  const result = (reply as { result: { content: Array<{ text: string }>; isError?: boolean } }).result;
  const text = result.content[0]!.text;
  return { text, isError: result.isError === true, json: result.isError ? {} : (JSON.parse(text) as Record<string, unknown>) };
}

beforeAll(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento-composite-')));
  fs.writeFileSync(path.join(root, 'a.ts'), 'const a = 1;\n');
});
afterAll(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('open_local_app', () => {
  const gateway: LocalAppGateway = {
    open: async (_tab, url) => {
      opened.push(url);
      return url.includes(':3000') ? { reachable: true, status: 200 } : { reachable: false, status: null };
    }
  };

  it('servidor de pé: abre; fora do ar: avisa sem abrir', async () => {
    expect((await tool('open_local_app', { port: 3000, path: '/login' }, context(gateway))).json).toEqual({ opened: 'http://localhost:3000/login', status: 200 });
    expect((await tool('open_local_app', { port: 5173 }, context(gateway))).json).toMatchObject({ opened: null });
  });

  it('só localhost: caminho tem de começar com /, sem host; sem navegador, erro claro', async () => {
    expect((await tool('open_local_app', { port: 3000, path: '@evil.com/' }, context(gateway))).isError).toBe(true);
    expect((await tool('open_local_app', { port: 3000, host: 'evil.com' }, context(gateway))).isError).toBe(true);
    expect((await tool('open_local_app', { port: 3000 })).text).toContain('desligado');
  });
});

describe('apply_edit aprovado traz os problemas do arquivo', () => {
  it('só erros e avisos do arquivo editado', async () => {
    responses = {
      startEdit: { id: 'e1' },
      awaitEdit: { status: 'applied' },
      getDiagnostics: [
        { path: path.join(root, 'a.ts'), severity: 'error', message: 'falta ;', line: 1, column: 5 },
        { path: path.join(root, 'a.ts'), severity: 'hint', message: 'dica', line: 1, column: 1 },
        { path: path.join(root, 'b.ts'), severity: 'error', message: 'outro arquivo', line: 2, column: 1 }
      ]
    };
    const result = await tool('apply_edit', { path: 'a.ts', edits: [{ old_text: 'a = 1', new_text: 'a = 2' }] });
    expect(result.json).toEqual({ applied: true, problems: [{ severity: 'error', message: 'falta ;', line: 1, column: 5 }] });
  });
});

describe('get_workspace_context', () => {
  it('cursor e seleção vêm junto, sem outra chamada', async () => {
    const position = { line: 1, column: 7 };
    responses = {
      getActiveEditor: { path: path.join(root, 'a.ts'), languageId: 'typescript', line: 1, column: 7, selectionStart: position, selectionEnd: position },
      getOpenFiles: [],
      getDiagnostics: [],
      getSelection: { path: path.join(root, 'a.ts'), start: { line: 1, column: 7 }, end: { line: 1, column: 12 }, text: 'a = 1' }
    };
    const { json } = await tool('get_workspace_context', {});
    expect(json).toMatchObject({ activeFile: 'a.ts', cursor: { line: 1, column: 7 }, selection: { path: 'a.ts', text: 'a = 1' } });
  });
});

describe('finish_recording', () => {
  it('pega o vídeo mais novo, gera o GIF e desenha os passos de texto no quadro', async () => {
    const dir = path.join(root, '.bento', 'gravacoes');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'velho.webm'), 'v');
    fs.utimesSync(path.join(dir, 'velho.webm'), new Date(2020, 1, 1), new Date(2020, 1, 1));
    fs.writeFileSync(path.join(dir, 'novo.webm'), 'n');
    const { json } = await tool('finish_recording', { title: 'Login', steps: ['Entrar', 'Painel'] });
    expect(json).toMatchObject({ video: '.bento/gravacoes/novo.webm', gif: '.bento/gravacoes/novo.gif', elements: 9 });
    expect(gifs.at(-1)).toContain('novo.webm');
    expect(flows.at(-1)?.steps.map((step) => step.label)).toEqual(['Entrar', 'Painel']);
  });

  it('sem steps só gera o GIF; sem vídeo, erro claro', async () => {
    const before = flows.length;
    expect((await tool('finish_recording', { title: 'Só GIF' })).json).not.toHaveProperty('board');
    expect(flows).toHaveLength(before);
    await fs.promises.rm(path.join(root, '.bento'), { recursive: true, maxRetries: 10, retryDelay: 100 });
    expect((await tool('finish_recording', { title: 'x' })).text).toContain('Nenhum vídeo');
  });
});

describe('save_flow e run_saved_flow', () => {
  const saved: Array<{ name: string; drop: ReadonlyArray<number>; checks: ReadonlyArray<unknown>; params?: unknown }> = [];
  const runs: unknown[] = [];
  const flows: FlowsGateway = {
    preview: () => [{ tool: 'browser_navigate', code: "await page.goto('http://localhost:3000/');" }, { tool: 'browser_click', code: 'await a();\nawait b();' }],
    save: async (_tab, { name, drop, checks, params }) => {
      saved.push({ name, drop, checks, ...(params && Object.keys(params).length > 0 ? { params } : {}) });
      return { file: `.bento/fluxos/${name}.flow.js`, steps: 1, verified: checks.length > 0, params: Object.keys(params ?? {}), secrets: [] };
    },
    list: async () => ['login'],
    run: async (_tab, _dir, name, params) => {
      runs.push(params);
      return { ok: name === 'login', steps: 3 };
    }
  };
  const withFlows = (): ToolContext => ({ ...context(), flows });

  it('preview numera os passos sem salvar; save passa os descartados', async () => {
    expect((await tool('save_flow', { name: 'login', preview: true }, withFlows())).json).toEqual({
      steps: ["1. browser_navigate: await page.goto('http://localhost:3000/');", '2. browser_click: await a();']
    });
    expect(saved).toEqual([]);
    expect((await tool('save_flow', { name: 'login', drop: [2] }, withFlows())).json).toMatchObject({ steps: 1 });
    expect(saved).toEqual([{ name: 'login', drop: [2], checks: [] }]);
    const checks = [{ url_contains: '/painel' }, { text_visible: 'Bem-vinda' }];
    expect((await tool('save_flow', { name: 'login', checks }, withFlows())).json).toMatchObject({ verified: true });
    expect(saved.at(-1)?.checks).toEqual(checks);
    expect((await tool('save_flow', { name: 'x', checks: [{ url_contains: '/a', text_visible: 'b' }] }, withFlows())).isError).toBe(true);
    expect((await tool('save_flow', { name: 'x', checks: [{ script: 'alert(1)' }] }, withFlows())).isError).toBe(true);
  });

  it('nome seguro (nada de caminho), lista sem name e erro claro sem navegador', async () => {
    expect((await tool('save_flow', { name: '../fora' }, withFlows())).isError).toBe(true);
    expect((await tool('run_saved_flow', { name: 'a/b' }, withFlows())).isError).toBe(true);
    expect((await tool('run_saved_flow', {}, withFlows())).json).toEqual({ flows: ['login'] });
    expect((await tool('run_saved_flow', { name: 'login' }, withFlows())).json).toEqual({ ok: true, steps: 3 });
    expect((await tool('run_saved_flow', { name: 'login' })).text).toContain('desligado');
  });

  it('params: nome seguro e só texto; chegam ao salvar e ao repetir', async () => {
    expect((await tool('save_flow', { name: 'login', params: { email: 'qa@x.dev' } }, withFlows())).json).toMatchObject({ params: ['email'], secrets: [] });
    expect(saved.at(-1)?.params).toEqual({ email: 'qa@x.dev' });
    expect((await tool('save_flow', { name: 'login', params: { 'Email-1': 'x' } }, withFlows())).isError).toBe(true);
    expect((await tool('save_flow', { name: 'login', params: { email: 1 } }, withFlows())).isError).toBe(true);
    expect((await tool('run_saved_flow', { name: 'login', params: { email: 'qa@x.dev' } }, withFlows())).json).toEqual({ ok: true, steps: 3 });
    expect(runs.at(-1)).toEqual({ email: 'qa@x.dev' });
    expect((await tool('run_saved_flow', { name: 'login', params: JSON.parse('{"__proto__":"x"}') as unknown }, withFlows())).isError).toBe(true);
  });
});

describe('save_session e use_session', () => {
  const calls: Array<[string, unknown]> = [];
  const sessions: SessionsGateway = {
    save: async (_tab, _dir, request) => {
      calls.push(['save', request]);
      return { profile: request.profile, file: `.bento/sessoes/${request.profile}.json`, cookies: 2, origins: 1 };
    },
    use: async (_tab, _dir, request) => {
      calls.push(['use', request]);
      return { profile: request.profile, restored: true, renewed: false, ok: true };
    }
  };
  const withSessions = (): ToolContext => ({ ...context(), sessions });

  it('perfil com ponto; check e login_flow passam adiante; resposta sem cookie', async () => {
    expect((await tool('save_session', { profile: 'qa.autora', login_flow: 'login-autora' }, withSessions())).json).toEqual({
      profile: 'qa.autora',
      file: '.bento/sessoes/qa.autora.json',
      cookies: 2,
      origins: 1
    });
    const use = await tool('use_session', { profile: 'qa.autora', check: { text_visible: 'Painel' } }, withSessions());
    expect(use.json).toEqual({ profile: 'qa.autora', restored: true, renewed: false, ok: true });
    expect(calls).toEqual([
      ['save', { profile: 'qa.autora', check: undefined, loginFlow: 'login-autora' }],
      ['use', { profile: 'qa.autora', check: { text_visible: 'Painel' }, loginFlow: undefined }]
    ]);
  });

  it('nome sem caminho, asserção de uma chave e erro claro sem navegador', async () => {
    expect((await tool('use_session', { profile: '../x' }, withSessions())).isError).toBe(true);
    expect((await tool('use_session', { profile: 'x.meta' }, withSessions())).isError).toBe(true);
    expect((await tool('use_session', { profile: 'qa', check: { script: 'x' } }, withSessions())).isError).toBe(true);
    expect((await tool('use_session', { profile: 'qa', login_flow: 'a/b' }, withSessions())).isError).toBe(true);
    expect((await tool('save_session', { profile: 'qa' })).text).toContain('desligado');
  });
});
