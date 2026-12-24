import { toolHints } from './toolHints';
import { z } from 'zod';
import { IDE_MCP_TOOLS, type ToolContext } from './IdeMcpTools';

const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const requestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional()
});
const callSchema = z.object({ name: z.string(), arguments: z.unknown().optional() });
const initSchema = z.object({ protocolVersion: z.string().optional() });

type RpcId = string | number | null;
export type RpcResponse =
  | { jsonrpc: '2.0'; id: RpcId; result: unknown }
  | { jsonrpc: '2.0'; id: RpcId; error: { code: number; message: string } };

function failure(id: RpcId, code: number, message: string): RpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

/** Ferramenta fora do catálogo: quase sempre um Claude ou um Bento de outra versão (R75). */
class UnknownToolError extends Error {
  public constructor(name: string) {
    super(
      `A ferramenta "${name.slice(0, 64)}" não existe nesta versão do Bento. Se ela é nova, reinicie o Bento para usar ` +
        'as ferramentas novas ("Reiniciar agora" na barra da janela) e reabra o Claude na mesma conversa.'
    );
  }
}

/** Aviso do Claude aberto com o catálogo antigo, uma vez, junto da resposta da ferramenta. */
async function withLaunchNotice(content: ReadonlyArray<{ type: 'text'; text: string }>, context: ToolContext) {
  const notice = await context.launchNotice?.().catch(() => null);
  return notice ? [...content, { type: 'text' as const, text: notice }] : content;
}

async function callTool(params: unknown, context: ToolContext): Promise<unknown> {
  const parsed = callSchema.parse(params);
  const tool = IDE_MCP_TOOLS.find((candidate) => candidate.name === parsed.name);
  if (!tool) {
    throw new UnknownToolError(parsed.name);
  }
  context.usage?.record(context.tabId, tool.name);
  try {
    return { content: await withLaunchNotice([{ type: 'text', text: await tool.run(parsed.arguments ?? {}, context) }], context) };
  } catch (error: unknown) {
    // Erros de ferramenta voltam ao modelo (isError) sem vazar detalhes internos.
    const message = error instanceof Error ? error.message : 'Falha ao executar a ferramenta.';
    return { content: await withLaunchNotice([{ type: 'text', text: message }], context), isError: true };
  }
}

async function dispatch(method: string, params: unknown, context: ToolContext): Promise<unknown> {
  switch (method) {
    case 'initialize': {
      const requested = initSchema.parse(params ?? {}).protocolVersion;
      return {
        protocolVersion: requested && SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'bento-ide', version: '0.1.0' }
      };
    }
    case 'ping':
      return {};
    case 'tools/list':
      return {
        tools: IDE_MCP_TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema, ...toolHints(name) }))
      };
    case 'tools/call':
      return callTool(params, context);
    default:
      throw new MethodNotFoundError();
  }
}

class MethodNotFoundError extends Error {}

/** Trata uma mensagem JSON-RPC. Notificações (sem id) não têm resposta: devolve null. */
export async function handleRpcMessage(raw: unknown, context: ToolContext): Promise<RpcResponse | null> {
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) {
    return failure(null, -32600, 'Requisição inválida.');
  }
  const { id, method, params } = parsed.data;
  if (id === undefined) {
    return null;
  }
  try {
    return { jsonrpc: '2.0', id, result: await dispatch(method, params, context) };
  } catch (error: unknown) {
    if (error instanceof MethodNotFoundError) {
      return failure(id, -32601, 'Método não encontrado.');
    }
    return failure(id, -32602, error instanceof UnknownToolError ? error.message : 'Parâmetros inválidos.');
  }
}
