import { z } from 'zod';
import { type OpenTabDto, type OpenTabsDto } from '@bento/core-domain';
import { type McpTool, type ToolContext } from '../ToolTypes';
import { asJson } from './ToolHelpers';

const listSchema = z.object({ all: z.boolean().default(false) }).strict();

/** Só o que difere do padrão, para a resposta sair curta (ela vai para o modelo). */
function compactTab(tab: OpenTabDto): Record<string, unknown> {
  return {
    id: tab.id,
    n: tab.index,
    title: tab.title,
    ...(tab.current ? { current: true } : {}),
    ...(tab.visible ? { visible: true } : {}),
    ...(tab.project ? { project: tab.project } : {}),
    dir: tab.dir,
    ...(tab.worktree ? { worktree: true } : {}),
    ...(tab.branch ? { branch: tab.branch } : {}),
    terminal: tab.terminal ? 'on' : 'off',
    claude: tab.claude,
    ...(tab.commands > 0 ? { cmds: tab.commands } : {})
  };
}

function compactList(listed: OpenTabsDto): string {
  const workspaces = listed.workspaces.map((workspace) => ({
    name: workspace.name,
    folders: workspace.folders,
    tabs: workspace.count,
    list: workspace.tabs.map(compactTab)
  }));
  const cut = listed.shown < listed.total ? { note: `Mostrando ${listed.shown} de ${listed.total} abas (limite da resposta).` } : {};
  return asJson({ total: listed.total, workspaces, ...cut });
}

async function listTabs(args: unknown, context: ToolContext): Promise<string> {
  const input = listSchema.parse(args ?? {});
  if (!context.tabs?.listTabs) {
    throw new Error('A lista de abas pelo MCP não está disponível nesta sessão.');
  }
  return compactList(await context.tabs.listTabs(context.tabId, input.all));
}

export const TAB_LIST_TOOLS: ReadonlyArray<McpTool> = [
  {
    name: 'list_tabs',
    description:
      'Só lê: abas abertas do Bento no workspace desta aba (all: true = todos os workspaces da pessoa, agrupados) e o ' +
      'que roda em cada uma: terminal (on/off), Claude (running, exited ou absent) e cmds (terminais de comando vivos). ' +
      'current = esta aba; visible = a que está na tela; dir relativo à pasta do workspace. Use antes do open_tab para ' +
      'não abrir aba repetida. Nunca mostra tela, comandos nem ambiente; até 50 abas.',
    inputSchema: {
      type: 'object',
      properties: { all: { type: 'boolean', description: 'true = todos os workspaces abertos no Bento (padrão: só o desta aba).' } }
    },
    run: (args, context) => listTabs(args, context)
  }
];
