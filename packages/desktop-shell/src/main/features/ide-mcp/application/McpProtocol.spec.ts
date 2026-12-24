import { describe, expect, it } from 'vitest';
import { handleRpcMessage } from './McpProtocol';
import { type ToolContext } from './ToolTypes';

function context(notices: Array<string | null>): ToolContext {
  return {
    tabId: 't1',
    workspaceDirectory: '/tmp/proj',
    projectDirectory: '/tmp/proj',
    launchNotice: async () => notices.shift() ?? null
  } as unknown as ToolContext;
}

const call = (name: string) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } });

describe('Claude de outra versão do Bento (R75)', () => {
  it('ferramenta desconhecida pede para reiniciar o Bento, em vez de só "indisponível"', async () => {
    const reply = await handleRpcMessage(call('open_tab_2'), context([]));
    expect(reply).toMatchObject({ error: { code: -32602 } });
    expect(JSON.stringify(reply)).toContain('reinicie o Bento para usar as ferramentas novas');
  });

  it('o aviso do Claude aberto com o catálogo antigo vai junto da resposta, quando houver', async () => {
    const notices: Array<string | null> = ['Aviso do Bento: reabra o Claude', null];
    const ctx = context(notices);
    const first = (await handleRpcMessage(call('open_file'), ctx)) as { result: { content: Array<{ text: string }> } };
    expect(first.result.content.at(-1)?.text).toBe('Aviso do Bento: reabra o Claude');
    const second = (await handleRpcMessage(call('open_file'), ctx)) as { result: { content: Array<{ text: string }> } };
    expect(second.result.content).toHaveLength(1);
  });
});
