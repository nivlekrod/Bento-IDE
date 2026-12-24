import { describe, expect, it } from 'vitest';
import { type OpenTabsDto } from '@bento/core-domain';
import { handleRpcMessage } from './McpProtocol';
import { type TabsGateway, type ToolContext } from './ToolTypes';

const LISTED: OpenTabsDto = {
  total: 3,
  shown: 2,
  workspaces: [
    {
      id: 'w1',
      name: 'Bento',
      folders: ['/p'],
      count: 3,
      tabs: [
        { id: 't1', index: 1, title: 'main', current: true, visible: true, dir: '.', project: null, worktree: false, branch: null, terminal: true, claude: 'running', commands: 2 },
        { id: 't2', index: 2, title: 'pix', current: false, visible: false, dir: 'worktrees/pix', project: null, worktree: true, branch: 'feat/pix', terminal: false, claude: 'absent', commands: 0 }
      ]
    }
  ]
};

function harness() {
  const calls: Array<{ tabId: string; all: boolean }> = [];
  const tabs: TabsGateway = {
    createWorktree: () => Promise.reject(new Error('x')),
    openTab: () => Promise.reject(new Error('x')),
    listTabs: async (tabId, all) => {
      calls.push({ tabId, all });
      return LISTED;
    }
  };
  const context = (gateway: TabsGateway | null = tabs): ToolContext => ({
    tabId: 'origem',
    workspaceDirectory: '/p',
    projectDirectory: '/p',
    bridge: { call: async () => null },
    fileOrigin: { describe: async () => '' },
    resources: { forTab: () => Promise.reject(new Error('x')) },
    recordings: { toGif: () => Promise.reject(new Error('x')), addFlow: () => Promise.reject(new Error('x')) },
    ...(gateway ? { tabs: gateway } : {})
  });
  const call = async (args: unknown, ctx = context()) => {
    const reply = await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_tabs', arguments: args } }, ctx);
    const result = (reply as { result: { content: Array<{ text: string }>; isError?: boolean } }).result;
    return { text: result.content[0]?.text ?? '', isError: result.isError === true };
  };
  return { calls, call, context };
}

describe('list_tabs (MCP)', () => {
  it('pergunta pela aba que chamou (só o workspace dela por padrão) e responde curto, sem campos padrão', async () => {
    const h = harness();
    const reply = JSON.parse((await h.call({})).text);
    expect(h.calls).toEqual([{ tabId: 'origem', all: false }]);
    expect(reply.workspaces[0]).toMatchObject({ name: 'Bento', folders: ['/p'], tabs: 3 });
    expect(reply.workspaces[0].list).toEqual([
      { id: 't1', n: 1, title: 'main', current: true, visible: true, dir: '.', terminal: 'on', claude: 'running', cmds: 2 },
      { id: 't2', n: 2, title: 'pix', dir: 'worktrees/pix', worktree: true, branch: 'feat/pix', terminal: 'off', claude: 'absent' }
    ]);
    expect(reply.note).toBe('Mostrando 2 de 3 abas (limite da resposta).');
  });

  it('all: true vai para o gateway; argumento estranho ou sem gateway é erro', async () => {
    const h = harness();
    await h.call({ all: true });
    expect(h.calls).toEqual([{ tabId: 'origem', all: true }]);
    expect((await h.call({ all: 'sim' })).isError).toBe(true);
    expect((await h.call({ other: 1 })).isError).toBe(true);
    expect((await h.call({}, h.context(null))).isError).toBe(true);
    const withoutList: TabsGateway = { createWorktree: () => Promise.reject(new Error('x')), openTab: () => Promise.reject(new Error('x')) };
    expect((await h.call({}, h.context(withoutList))).isError).toBe(true);
  });

  it('é só leitura no tools/list', async () => {
    const reply = await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, harness().context());
    const tools = (reply as { result: { tools: Array<{ name: string; annotations: { readOnlyHint: boolean } }> } }).result.tools;
    expect(tools.find((tool) => tool.name === 'list_tabs')?.annotations.readOnlyHint).toBe(true);
  });
});
