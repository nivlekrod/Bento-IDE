import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleRpcMessage } from './McpProtocol';
import { type ProjectResourcesDto } from '@bento/core-domain';
import { type IdeBridge } from './ToolTypes';
import { REUSE_RECOMMENDATION } from './tools/ResourceTools';
import { applyTextEdits } from './tools/EditTools';

let base: string;
let root: string;
let file: string;
const calls: Array<{ method: string; params: unknown }> = [];
let responses: Record<string, unknown> = {};

const bridge: IdeBridge = {
  call: async (_tab, method, params) => {
    calls.push({ method, params });
    return responses[method] ?? null;
  }
};

const container = { image: 'api:dev', health: null, startedAt: null, restartCount: 0, cpuPercent: null, memoryBytes: null, owner: null };
const resources = {
  forTab: async (): Promise<ProjectResourcesDto> => ({
    generatedAt: '2026-12-14T00:00:00Z',
    projectRoot: root,
    worktrees: [{ directory: root, label: '.', isRoot: true, branchName: 'main', tabTitles: ['Aba 1'], dirty: false, diskBytes: null, memoryBytes: 0 }],
    diskBytes: null,
    memoryBytes: 0,
    docker: {
      available: true,
      groups: [
        { kind: 'root', label: '.', containers: [{ ...container, name: 'p-api-1', service: 'api', state: 'running', ports: ['8000→8000/tcp'] }] },
        { kind: 'environment', label: 'worktrees/fl-1', containers: [{ ...container, name: 'fl1-api-1', service: 'api', state: 'exited', ports: [] }] }
      ],
      volumes: [],
      images: [],
      alerts: [{ kind: 'orphan-volume', message: 'Volume órfão (nenhum container usa): p_cache' }]
    },
    reclaim: []
  })
};

const gifCalls: Array<{ video: string; output: string }> = [];
const flows: unknown[] = [];
const recordings = {
  toGif: async (video: string, output: string) => {
    gifCalls.push({ video, output });
    return { frames: 3, bytes: 10 };
  },
  addFlow: async (_tabId: string, diagram: unknown) => {
    flows.push(diagram);
    return { workspaceId: 'w', elements: 7 };
  }
};

async function tool(name: string, args: unknown): Promise<{ text: string; isError: boolean }> {
  const reply = await handleRpcMessage(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    { tabId: 't', workspaceDirectory: root, projectDirectory: root, bridge, fileOrigin: { describe: async () => 'x' }, resources, recordings, settleMs: 0 }
  );
  const result = (reply as { result: { content: Array<{ text: string }>; isError?: boolean } }).result;
  return { text: result.content[0]!.text, isError: result.isError === true };
}

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento-tools-')));
  root = path.join(base, 'proj');
  fs.mkdirSync(root);
  file = path.join(root, 'a.ts');
  fs.writeFileSync(file, 'const a = 1;\nconst b = 2;\n');
  fs.writeFileSync(path.join(base, 'fora.ts'), 'segredo');
});
afterAll(() => fs.promises.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('applyTextEdits', () => {
  it('exige trecho único e aplica em sequência', () => {
    expect(applyTextEdits('a b a', [{ old_text: 'b', new_text: 'c' }])).toBe('a c a');
    expect(() => applyTextEdits('a b a', [{ old_text: 'a', new_text: 'x' }])).toThrow('2 vezes');
    expect(() => applyTextEdits('a', [{ old_text: 'z', new_text: 'x' }])).toThrow('não encontrado');
    expect(applyTextEdits('x', [{ old_text: 'x', new_text: '$&' }])).toBe('$&');
  });
});

describe('ferramentas de leitura', () => {
  it('filtram o que está fora da pasta da aba', async () => {
    responses = {
      getOpenFiles: [
        { path: file, dirty: true, active: true },
        { path: path.join(base, 'fora.ts'), dirty: false, active: false }
      ],
      getDiagnostics: [
        { path: file, severity: 'error', message: 'x', line: 1, column: 1 },
        { path: path.join(base, 'fora.ts'), severity: 'warning', message: 'y', line: 1, column: 1 }
      ],
      getActiveEditor: { path: file, languageId: 'typescript', line: 2, column: 3, selectionStart: { line: 2, column: 3 }, selectionEnd: { line: 2, column: 3 } },
      getSelection: { path: path.join(base, 'fora.ts'), start: { line: 1, column: 1 }, end: { line: 1, column: 8 }, text: 'segredo' },
      getActiveFileContent: { path: file, languageId: 'typescript', dirty: false, content: 'const a = 1;', truncated: false }
    };
    expect(JSON.parse((await tool('get_open_files', {})).text)).toEqual([{ path: 'a.ts', dirty: true, active: true }]);
    expect(JSON.parse((await tool('get_diagnostics', {})).text)).toHaveLength(1);
    expect(JSON.parse((await tool('get_cursor_position', {})).text)).toEqual({ path: 'a.ts', line: 2, column: 3 });
    expect(JSON.parse((await tool('get_editor_selection', {})).text)).toEqual({ active: false });
    expect(JSON.parse((await tool('get_active_file_content', {})).text)).toMatchObject({ path: 'a.ts', content: 'const a = 1;' });
    const context = JSON.parse((await tool('get_workspace_context', {})).text);
    expect(context).toMatchObject({ workspaceName: 'proj', activeFile: 'a.ts', diagnostics: { error: 1, warning: 0 } });
    expect(JSON.stringify(context)).not.toContain('fora.ts');
  });

  it('resposta inesperada do IDE vira erro, não dado', async () => {
    responses = { getOpenFiles: 'lixo' };
    expect((await tool('get_open_files', {})).isError).toBe(true);
  });
});

describe('apply_edit', () => {
  it('propõe com o conteúdo original e novo, sem escrever em disco', async () => {
    responses = { startEdit: { id: 'e1' }, awaitEdit: { status: 'rejected', reason: 'recusou' } };
    const result = await tool('apply_edit', { path: 'a.ts', edits: [{ old_text: 'a = 1', new_text: 'a = 10' }] });
    expect(JSON.parse(result.text)).toEqual({ applied: false, reason: 'recusou' });
    expect(calls.at(-2)).toEqual({
      method: 'startEdit',
      params: { absolutePath: file, original: 'const a = 1;\nconst b = 2;\n', proposed: 'const a = 10;\nconst b = 2;\n' }
    });
    expect(calls.at(-1)).toEqual({ method: 'awaitEdit', params: { id: 'e1', waitMs: 25000 } });
    expect(fs.readFileSync(file, 'utf-8')).toBe('const a = 1;\nconst b = 2;\n');
  });

  it('sem decisão ainda devolve pending com edit_id, e check_edit continua a espera', async () => {
    responses = { startEdit: { id: 'e2' }, awaitEdit: { status: 'pending' } };
    const first = JSON.parse((await tool('apply_edit', { path: 'a.ts', edits: [{ old_text: 'a = 1', new_text: 'a = 10' }] })).text);
    expect(first).toMatchObject({ pending: true, edit_id: 'e2' });
    responses = { awaitEdit: { status: 'applied' } };
    expect(JSON.parse((await tool('check_edit', { edit_id: 'e2' })).text)).toEqual({ applied: true, problems: [] });
  });

  it('recusa fora da pasta, arquivo inexistente e trecho ambíguo sem consultar o IDE', async () => {
    const before = calls.length;
    const edit = [{ old_text: 'const', new_text: 'let' }];
    expect((await tool('apply_edit', { path: '../fora.ts', edits: edit })).isError).toBe(true);
    expect((await tool('apply_edit', { path: 'nao-existe.ts', edits: edit })).isError).toBe(true);
    expect((await tool('apply_edit', { path: 'a.ts', edits: edit })).isError).toBe(true);
    expect(calls.length).toBe(before);
  });

  it('show_diff valida o caminho e nunca grava', async () => {
    expect((await tool('show_diff', { path: '../fora.ts', new_content: 'x' })).isError).toBe(true);
    expect((await tool('show_diff', { path: 'a.ts', new_content: 'novo' })).isError).toBe(false);
    expect(fs.readFileSync(file, 'utf-8')).toContain('const a = 1');
  });
});

describe('execute_ide_command', () => {
  it('só executa comandos da lista fechada', async () => {
    const before = calls.length;
    expect((await tool('execute_ide_command', { command: 'core.save' })).isError).toBe(false);
    for (const bad of ['workbench.action.terminal.new', 'terminal:new', 'core.saveAll; rm -rf /', 'constructor']) {
      expect((await tool('execute_ide_command', { command: bad })).isError).toBe(true);
    }
    expect(calls.length).toBe(before + 1);
  });
});

describe('reveal_file', () => {
  it('valida o caminho antes de chamar o IDE', async () => {
    expect((await tool('reveal_file', { path: '../fora.ts' })).isError).toBe(true);
    expect((await tool('reveal_file', { path: 'a.ts' })).isError).toBe(false);
  });
});

describe('list_environment_resources', () => {
  it('diz o que já está up, de onde subiu, o parado e os alertas, e só recomenda reaproveitar', async () => {
    const { text, isError } = await tool('list_environment_resources', {});
    expect(isError).toBe(false);
    expect(JSON.parse(text)).toEqual({
      project: root,
      yourEnvironment: '.',
      dockerAvailable: true,
      running: [{ service: 'api', container: 'p-api-1', environment: 'raiz do projeto', owner: null, ports: ['8000→8000/tcp'], health: null }],
      stoppedInProject: ['fl1-api-1'],
      alerts: ['Volume órfão (nenhum container usa): p_cache'],
      recommendation: REUSE_RECOMMENDATION
    });
  });
});

describe('gravações: GIF e fluxo no Quadro', () => {
  it('convert_video_to_gif só aceita vídeo e saída dentro da pasta da aba', async () => {
    fs.mkdirSync(path.join(root, '.bento', 'gravacoes'), { recursive: true });
    fs.writeFileSync(path.join(root, '.bento', 'gravacoes', 'fluxo.webm'), 'x');
    const ok = await tool('convert_video_to_gif', { video: '.bento/gravacoes/fluxo.webm' });
    expect(ok.isError).toBe(false);
    expect(JSON.parse(ok.text)).toMatchObject({ gif: '.bento/gravacoes/fluxo.gif', frames: 3 });
    expect((await tool('convert_video_to_gif', { video: '/etc/passwd' })).isError).toBe(true);
    expect((await tool('convert_video_to_gif', { video: '.bento/gravacoes/fluxo.webm', output: 'a.png' })).isError).toBe(true);
    expect(gifCalls).toHaveLength(1);
  });

  it('draw_flow_on_board lê o print (PNG pelo conteúdo) e manda o fluxo para o quadro', async () => {
    const png = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
    png.writeUInt32BE(1280, 16);
    png.writeUInt32BE(720, 20);
    fs.writeFileSync(path.join(root, 'login.png'), png);
    const reply = await tool('draw_flow_on_board', {
      title: 'Login',
      steps: [{ id: 'a', label: 'Login', image: 'login.png' }, { id: 'b', label: 'Painel' }]
    });
    expect(reply.isError).toBe(false);
    const [diagram] = flows as Array<{ steps: Array<{ image?: { width: number; mimeType: string } }>; links: unknown[] }>;
    expect(diagram?.steps[0]?.image).toMatchObject({ width: 1280, mimeType: 'image/png' });
    expect(diagram?.links).toEqual([]);
    fs.writeFileSync(path.join(root, 'falso.png'), 'não é imagem');
    expect((await tool('draw_flow_on_board', { title: 'x', steps: [{ id: 'a', label: 'A', image: 'falso.png' }] })).isError).toBe(true);
  });

  it('write_on_board: só o texto vem da IA; fluxo vira passos ligados e checklist vira texto sem caixa', async () => {
    const reply = await tool('write_on_board', { text: '# Deploy\n- Build\n- Testes\n- Publicar', format: 'flow' });
    expect(reply.isError).toBe(false);
    const diagram = flows[flows.length - 1] as { title: string; steps: Array<{ label: string }>; connect?: boolean } | undefined;
    expect(diagram?.title).toBe('Deploy');
    expect(diagram?.steps.map((step) => step.label)).toEqual(['Build', 'Testes', 'Publicar']);
    expect(diagram?.connect).toBeUndefined();
    expect(JSON.parse((await tool('write_on_board', { text: '- [x] Build\n- [ ] Publicar' })).text)).toEqual({ drawn: 'texto sem caixa', items: 1 });
    const checklist = flows[flows.length - 1] as { steps: Array<{ label: string }>; connect?: boolean } | undefined;
    expect(checklist?.steps.map((step) => step.label)).toEqual(['☑ Build\n☐ Publicar']);
    expect((await tool('write_on_board', { text: '' })).isError).toBe(true);
    expect((await tool('write_on_board', { text: 'a', format: 'mapa' })).isError).toBe(true);
  });
});
