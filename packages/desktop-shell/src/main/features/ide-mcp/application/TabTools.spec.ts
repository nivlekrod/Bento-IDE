import { describe, expect, it } from 'vitest';
import { handleRpcMessage } from './McpProtocol';
import { type TabsGateway, type ToolContext } from './ToolTypes';

type OpenRequest = Parameters<TabsGateway['openTab']>[1];

function harness(claudeStarted = true) {
  const opened: OpenRequest[] = [];
  const created: unknown[] = [];
  const tabs: TabsGateway = {
    createWorktree: async (_tabId, wish) => {
      created.push(wish);
      return { directory: '/p/worktrees/x', checkouts: [{ repositoryPath: '.', directory: '/p/worktrees/x', branchName: 'feat/x', baseBranch: 'main' }] };
    },
    openTab: async (_tabId, request) => {
      opened.push(request);
      return { title: request.title, directory: '/p', worktrees: [], claudeStarted };
    }
  };
  const context = (withTabs = true): ToolContext => ({
    tabId: 'origem',
    workspaceDirectory: '/p',
    projectDirectory: '/p',
    bridge: { call: async () => null },
    fileOrigin: { describe: async () => '' },
    resources: { forTab: () => Promise.reject(new Error('x')) },
    recordings: { toGif: () => Promise.reject(new Error('x')), addFlow: () => Promise.reject(new Error('x')) },
    ...(withTabs ? { tabs } : {})
  });
  const call = async (name: string, args: unknown, ctx = context()) => {
    const reply = await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, ctx);
    const result = (reply as { result: { content: Array<{ text: string }>; isError?: boolean } }).result;
    return { text: result.content[0]?.text ?? '', isError: result.isError === true };
  };
  return { opened, created, call, context };
}

describe('create_worktree (MCP)', () => {
  it('passa tarefa, branch, base e repositórios e devolve pastas e branches', async () => {
    const h = harness();
    const reply = await h.call('create_worktree', { task: 'x', branch: 'feat/x', base: 'main' });
    expect(h.created).toEqual([{ task: 'x', branchName: 'feat/x', baseBranch: 'main', repositories: undefined }]);
    expect(JSON.parse(reply.text)).toMatchObject({ directory: '/p/worktrees/x', worktrees: [{ branch: 'feat/x', base: 'main' }] });
  });

  it('skip_folders (desligado por padrão) vai no pedido e a resposta traz o tamanho e como trazer de volta', async () => {
    const h = harness();
    const plain = JSON.parse((await h.call('create_worktree', { task: 'x' })).text);
    expect(plain).not.toHaveProperty('skipped');
    const skipped = [{ path: 'app/src/main/jniLibs', bytes: 914 * 1024 * 1024 }];
    const withSkipped: ToolContext = {
      ...h.context(false),
      tabs: { createWorktree: async () => ({ directory: '/p/worktrees/x', checkouts: [], skipped }), openTab: () => Promise.reject(new Error('x')) }
    };
    const reply = JSON.parse((await h.call('create_worktree', { task: 'x', skip_folders: ['app/src/main/jniLibs'] }, withSkipped)).text);
    expect(reply.skipped).toEqual([{ folder: 'app/src/main/jniLibs', size: '914 MB' }]);
    expect(reply.skipped_note).toContain('git sparse-checkout disable');
    await h.call('create_worktree', { task: 'y', skip_folders: ['libs'] });
    expect(h.created.at(-1)).toMatchObject({ task: 'y', skipFolders: ['libs'] });
  });

  it('base do servidor sem atualizar: o aviso vem em warnings no create_worktree e no open_tab', async () => {
    const h = harness();
    const notices = ['Base do servidor sem atualizar: origin não respondeu'];
    const offline: ToolContext = {
      ...h.context(false),
      tabs: {
        createWorktree: async () => ({ directory: '/p/worktrees/x', checkouts: [], notices }),
        openTab: async (_tabId, request) => ({ title: request.title, directory: '/p/worktrees/x', worktrees: [], claudeStarted: true, notices })
      }
    };
    const created = JSON.parse((await h.call('create_worktree', { task: 'x', base: 'origin/dev' }, offline)).text);
    expect(created.warnings).toEqual(notices);
    const opened = JSON.parse((await h.call('open_tab', { title: 'X', prompt: 'p', folder: 'new_worktree', branch: 'x', base: 'origin/dev' }, offline)).text);
    expect(opened.warnings).toEqual(notices);
    expect(opened).not.toHaveProperty('notices');
    expect(JSON.parse((await h.call('create_worktree', { task: 'x' })).text)).not.toHaveProperty('warnings');
  });

  it('mais de 3 repositórios ou sem gateway: erro para o modelo, nada criado', async () => {
    const h = harness();
    expect((await h.call('create_worktree', { task: 'x', repositories: ['a', 'b', 'c', 'd'] })).isError).toBe(true);
    expect((await h.call('create_worktree', { task: 'x' }, h.context(false))).isError).toBe(true);
    expect(h.created).toEqual([]);
  });
});

describe('open_tab (MCP)', () => {
  it('uma aba por chamada, na pasta da origem por padrão', async () => {
    const h = harness();
    const reply = await h.call('open_tab', { title: 'Testes', prompt: 'Rode os testes' });
    expect(h.opened).toEqual([{ title: 'Testes', prompt: 'Rode os testes', folder: { kind: 'same' } }]);
    expect(JSON.parse(reply.text).note).toContain('segundo plano');
  });

  it('worktree e new_worktree pedem o caminho ou a branch', async () => {
    const h = harness();
    expect((await h.call('open_tab', { title: 'A', prompt: 'p', folder: 'worktree' })).isError).toBe(true);
    expect((await h.call('open_tab', { title: 'A', prompt: 'p', folder: 'new_worktree' })).isError).toBe(true);
    await h.call('open_tab', { title: 'A', prompt: 'p', folder: 'worktree', worktree: '/p/worktrees/x' });
    await h.call('open_tab', { title: 'B', prompt: 'p', folder: 'new_worktree', branch: 'feat/y', repositories: ['api'] });
    expect(h.opened.map((item) => item.folder)).toEqual([
      { kind: 'worktree', directory: '/p/worktrees/x' },
      { kind: 'new_worktree', wish: { task: 'feat/y', branchName: 'feat/y', baseBranch: undefined, repositories: ['api'] } }
    ]);
  });

  it('título vazio ou comprido demais e argumento desconhecido não abrem nada', async () => {
    const h = harness();
    expect((await h.call('open_tab', { title: '', prompt: 'p' })).isError).toBe(true);
    expect((await h.call('open_tab', { title: 'x'.repeat(41), prompt: 'p' })).isError).toBe(true);
    expect((await h.call('open_tab', { title: 'A', prompt: 'p', tabs: 2 })).isError).toBe(true);
    expect(h.opened).toEqual([]);
  });

  it('Claude da aba nova não subiu: a resposta avisa que ele abre quando a pessoa entrar', async () => {
    const h = harness(false);
    expect(JSON.parse((await h.call('open_tab', { title: 'A', prompt: 'p' })).text).note).toContain('quando a pessoa entrar');
  });
});
