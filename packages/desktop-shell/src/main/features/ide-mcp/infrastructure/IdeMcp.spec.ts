import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectMode, holdFile, windowsOnly } from '@bento/test-support';
import { type IdeBridge } from '../application/IdeMcpTools';
import { buildIdeCallScript } from './IdeBridgeScript';
import { IdeMcpHttpServer } from './IdeMcpHttpServer';
import { browserMcpServer, IdeMcpRuntime } from './IdeMcpRuntime';
import { McpIdentity } from './McpIdentity';
import { resolveInsideWorkspace, toWorkspaceRelative } from '../application/WorkspacePathGuard';

let root: string;
let outside: string;

beforeAll(() => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-mcp-'));
  root = path.join(base, 'proj');
  outside = path.join(base, 'fora');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export {};\n');
  fs.writeFileSync(path.join(outside, 'segredo.txt'), 'x');
  fs.symlinkSync(outside, path.join(root, 'atalho'), 'junction');
});

afterAll(() => fs.promises.rm(path.dirname(root), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('resolveInsideWorkspace', () => {
  it('aceita relativo e absoluto dentro da pasta', async () => {
    const expected = fs.realpathSync(path.join(root, 'src', 'a.ts'));
    expect(await resolveInsideWorkspace(root, 'src/a.ts')).toBe(expected);
    expect(await resolveInsideWorkspace(root, path.join(root, 'src', 'a.ts'))).toBe(expected);
  });

  it('recusa ../, absoluto de fora, NUL e link simbólico que escapa', async () => {
    await expect(resolveInsideWorkspace(root, '../fora/segredo.txt')).rejects.toThrow('fora');
    await expect(resolveInsideWorkspace(root, '/etc/passwd')).rejects.toThrow('fora');
    await expect(resolveInsideWorkspace(root, 'src/a.ts\0.png')).rejects.toThrow('fora');
    await expect(resolveInsideWorkspace(root, 'atalho/segredo.txt')).rejects.toThrow('fora');
    await expect(resolveInsideWorkspace(root, '')).rejects.toThrow('fora');
  });

  it('toWorkspaceRelative esconde o que está fora', () => {
    expect(toWorkspaceRelative(root, path.join(root, 'src', 'a.ts'))).toBe('src/a.ts');
    expect(toWorkspaceRelative(root, '/etc/passwd')).toBeNull();
  });
});

describe('McpIdentity', () => {
  it('emite token que só vale para a aba e persiste o segredo', async () => {
    const file = path.join(path.dirname(root), 'secret');
    const identity = new McpIdentity(file);
    const token = await identity.issueToken('tab-1');
    expect(await identity.verify(token)).toBe('tab-1');
    expect(await new McpIdentity(file).verify(token)).toBe('tab-1');
    expect(await identity.verify(token.replace('tab-1', 'tab-2'))).toBeNull();
    expect(await identity.verify('lixo')).toBeNull();
    expectMode(file, 0o600);
  });

  windowsOnly('arquivo aberto por outro programa').it('segredo preso não vira segredo novo: o token das abas abertas continua valendo', async () => {
    const file = path.join(path.dirname(root), 'secret-preso');
    const token = await new McpIdentity(file).issueToken('tab-1');
    await holdFile(file, 250, 'everything');
    expect(await new McpIdentity(file).verify(token)).toBe('tab-1');
    const holder = await holdFile(file, 60_000, 'everything');
    const waiting = new McpIdentity(file);
    await expect(waiting.issueToken('tab-1')).rejects.toThrow('EBUSY');
    await holder.release();
    expect(await waiting.issueToken('tab-1')).toBe(token);
  }, 30_000);
});

describe('buildIdeCallScript', () => {
  it('só aceita métodos da lista e embute parâmetros como JSON', () => {
    expect(buildIdeCallScript('openFile', { absolutePath: '"); alert(1); ("' })).toContain(
      JSON.stringify({ absolutePath: '"); alert(1); ("' })
    );
    expect(() => buildIdeCallScript('eval' as never, {})).toThrow();
  });
});

describe('IdeMcpHttpServer', () => {
  const calls: Array<{ method: string; params: unknown }> = [];
  const bridge: IdeBridge = {
    call: async (_tabId, method, params) => {
      calls.push({ method, params });
      return method === 'getActiveEditor'
        ? { path: path.join(fs.realpathSync(root), 'src', 'a.ts'), languageId: 'typescript', line: 3, column: 1, selectionStart: { line: 3, column: 1 }, selectionEnd: { line: 3, column: 1 } }
        : null;
    }
  };
  let server: IdeMcpHttpServer;
  let url: string;
  let token: string;

  beforeAll(async () => {
    const identity = new McpIdentity(path.join(path.dirname(root), 'secret2'));
    token = await identity.issueToken('tab-1');
    server = new IdeMcpHttpServer({
      identity,
      bridge,
      portFile: path.join(path.dirname(root), 'port'),
      resolveTab: async (id) => (id === 'tab-1' ? { workspaceDirectory: root, projectDirectory: root } : null),
      fileOrigin: { describe: async () => 'x' },
      resources: { forTab: () => Promise.reject(new Error('sem recursos')) },
      recordings: { toGif: () => Promise.reject(new Error('sem gif')), addFlow: () => Promise.reject(new Error('sem quadro')) }
    });
    url = await server.url();
  });
  afterAll(() => server.stop());

  const rpc = (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

  it('exige token válido', async () => {
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, {})).status).toBe(401);
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: 'Bearer x.y' })).status).toBe(401);
  });

  it('recusa requisições com Origin (páginas web)', async () => {
    const response = await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: `Bearer ${token}`, origin: 'http://evil.test' });
    expect(response.status).toBe(403);
  });

  it('initialize e tools/list', async () => {
    const init = await (await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).json();
    expect(init.result.protocolVersion).toBe('2025-06-18');
    const list = await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual([
      'open_file',
      'open_file_at_line',
      'reveal_file',
      'get_active_editor',
      'get_open_files',
      'get_editor_selection',
      'get_cursor_position',
      'get_active_file_content',
      'get_workspace_context',
      'get_diagnostics',
      'show_diff',
      'apply_edit',
      'check_edit',
      'execute_ide_command',
      'list_environment_resources',
      'create_worktree',
      'open_tab',
      'list_tabs',
      'convert_video_to_gif',
      'draw_flow_on_board',
      'finish_recording',
      'open_local_app',
      'save_flow',
      'run_saved_flow',
      'save_session',
      'use_session',
      'click_smart',
      'prepare_recording',
      'check_video',
      'browser_here',
      'close_browser',
      'scroll_page',
      'write_on_board',
      'read_board',
      'erase_from_board',
      'add_reminder',
      'update_reminder',
      'list_reminders',
      'remove_reminder'
    ]);
    expect((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
  });

  it('open_file_at_line valida o caminho e chama o IDE com caminho absoluto resolvido', async () => {
    const ok = await (await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'open_file_at_line', arguments: { path: 'src/a.ts', line: 7 } } })).json();
    expect(ok.result.isError).toBeUndefined();
    expect(calls.at(-1)).toEqual({ method: 'openFile', params: { absolutePath: fs.realpathSync(path.join(root, 'src', 'a.ts')), line: 7, column: 1, origin: null } });

    const before = calls.length;
    for (const bad of ['../fora/segredo.txt', 'atalho/segredo.txt', '/etc/passwd']) {
      const res = await (await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'open_file', arguments: { path: bad } } })).json();
      expect(res.result.isError).toBe(true);
    }
    expect(calls.length).toBe(before);
  });

  it('get_active_editor devolve caminho relativo', async () => {
    const res = await (await rpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_active_editor', arguments: {} } })).json();
    expect(JSON.parse(res.result.content[0].text)).toMatchObject({ active: true, path: 'src/a.ts', line: 3 });
  });

  it('ferramenta desconhecida e método inexistente dão erro', async () => {
    const unknownTool = await (await rpc({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'delete_everything', arguments: {} } })).json();
    expect(unknownTool.error.message).toContain('reinicie o Bento para usar as ferramentas novas');
    const unknownMethod = await (await rpc({ jsonrpc: '2.0', id: 7, method: 'resources/list' })).json();
    expect(unknownMethod.error.code).toBe(-32601);
  });
});

describe('IdeMcpRuntime.writeConfigForTab', () => {
  it('inclui o bento-browser só quando há endpoint, com arquivo 0600', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-mcp-cfg-'));
    const runtime = new IdeMcpRuntime({
      directory: dir,
      bridge: { call: async () => null },
      resolveTab: async () => null,
      fileOrigin: { describe: async () => 'x' },
      resources: { forTab: () => Promise.reject(new Error('sem recursos')) },
      recordings: { toGif: () => Promise.reject(new Error('sem gif')), addFlow: () => Promise.reject(new Error('sem quadro')) }
    });
    const withFile = await runtime.writeConfigForTab('t1', 'http://127.0.0.1:39300');
    const withBrowser = JSON.parse(fs.readFileSync(withFile, 'utf8'));
    const browser = withBrowser.mcpServers['bento-browser'];
    // Versão fixa do package.json, direto no node: nada de npx nem @latest; em dev, sem env extra.
    expect(browser.command).toBe('node');
    expect(browser.env).toBeUndefined();
    expect(browser.args).toEqual([expect.stringMatching(/@playwright[\\/]mcp[\\/]cli\.js$/), '--caps', 'devtools,testing,storage', '--console-level', 'error', '--cdp-endpoint', 'http://127.0.0.1:39300']);
    expect(fs.existsSync(browser.args[0])).toBe(true);
    expectMode(withFile, 0o600);
    const without = JSON.parse(fs.readFileSync(await runtime.writeConfigForTab('t2'), 'utf8'));
    expect(without.mcpServers['bento-browser']).toBeUndefined();
    expect(without.mcpServers['bento-ide']).toBeDefined();
    // A porta que o Claude da aba recebeu é lida de volta (reabrir o Bento não muda a porta da aba).
    expect(await runtime.readBrowserPort('t1')).toBe(39300);
    expect(await runtime.readBrowserPort('t2')).toBeNull();
    expect(await runtime.readBrowserPort('sem-arquivo')).toBeNull();
    fs.writeFileSync(path.join(dir, 't3.json'), '{quebrado');
    expect(await runtime.readBrowserPort('t3')).toBeNull();
    await runtime.stop();
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});

describe('browserMcpServer', () => {
  it('monta o comando com os argumentos do lançamento antes do --cdp-endpoint e o ambiente dele', () => {
    const server = browserMcpServer('http://127.0.0.1:39300', {
      command: '/home/u/Applications/Bento-IDE.AppImage',
      args: ['/home/u/.config/bento/mcp/bento-browser-mcp.cjs'],
      env: { ELECTRON_RUN_AS_NODE: '1' },
      launcher: 'x'
    });
    expect(server).toEqual({
      type: 'stdio',
      command: '/home/u/Applications/Bento-IDE.AppImage',
      args: ['/home/u/.config/bento/mcp/bento-browser-mcp.cjs', '--caps', 'devtools,testing,storage', '--console-level', 'error', '--cdp-endpoint', 'http://127.0.0.1:39300'],
      env: { ELECTRON_RUN_AS_NODE: '1' }
    });
  });

  it('sem variáveis extras não grava env', () => {
    const server = browserMcpServer('http://127.0.0.1:39300', { command: 'node', args: ['/r/cli.js'], env: {}, launcher: null });
    expect(server).toEqual({ type: 'stdio', command: 'node', args: ['/r/cli.js', '--caps', 'devtools,testing,storage', '--console-level', 'error', '--cdp-endpoint', 'http://127.0.0.1:39300'] });
    const recording = browserMcpServer('http://x:1', { command: 'node', args: ['/r/cli.js'], env: {}, launcher: null }, '/ws/.bento/gravacoes');
    expect(recording.args).toEqual(['/r/cli.js', '--caps', 'devtools,testing,storage', '--output-dir', '/ws/.bento/gravacoes', '--console-level', 'error', '--cdp-endpoint', 'http://x:1']);
  });

  it('modo econômico: ações sem snapshot e prints só em arquivo', () => {
    const lean = browserMcpServer('http://x:1', { command: 'node', args: ['/r/cli.js'], env: {}, launcher: null }, null, { lean: true });
    expect(lean.args).toEqual(['/r/cli.js', '--caps', 'devtools,testing,storage', '--console-level', 'error', '--snapshot-mode', 'none', '--image-responses', 'omit', '--cdp-endpoint', 'http://x:1']);
  });
});
