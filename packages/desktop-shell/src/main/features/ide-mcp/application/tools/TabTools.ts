import { z } from 'zod';
import { MAX_SKIP_FOLDERS, MAX_WORKTREES_PER_CALL, type OpenTabFolderChoice, type SkippedFolder, type WorktreeWish } from '@bento/core-domain';
import { type McpTool, type TabsGateway, type ToolContext } from '../ToolTypes';
import { asJson } from './ToolHelpers';

const name = z.string().trim().min(1).max(100);
const worktreeFields = {
  branch: name.optional(),
  base: name.optional(),
  repositories: z.array(z.string().trim().min(1).max(1024)).min(1).max(MAX_WORKTREES_PER_CALL).optional(),
  skip_folders: z.array(z.string().trim().min(1).max(1024)).min(1).max(MAX_SKIP_FOLDERS).optional()
};
const createSchema = z.object({ task: name, ...worktreeFields }).strict();
const openSchema = z
  .object({
    title: z.string().trim().min(1).max(40),
    prompt: z.string().trim().min(1).max(8000),
    folder: z.enum(['same', 'worktree', 'new_worktree']).default('same'),
    worktree: z.string().trim().min(2).max(4096).optional(),
    ...worktreeFields
  })
  .strict();

const WORKTREE_PROPERTIES = {
  base: {
    type: 'string',
    description:
      'Branch de origem (opcional): padrão a da aba ou a principal do projeto. Local ("develop") ou do servidor ("origin/develop", ' +
      'atualizada antes; sem resposta do servidor, usa a cópia local e avisa em warnings).'
  },
  repositories: {
    type: 'array',
    items: { type: 'string' },
    maxItems: MAX_WORKTREES_PER_CALL,
    description: 'Pasta mãe: repositórios (caminho relativo), até 3; padrão os marcados na aba.'
  },
  skip_folders: {
    type: 'array',
    items: { type: 'string' },
    maxItems: MAX_SKIP_FOLDERS,
    description:
      'Opcional, desligado por padrão: pastas pesadas que a worktree não baixa (sparse checkout só nela), relativas à pasta ' +
      'do projeto (na pasta mãe, com o repositório na frente). Só quando a pessoa pedir; a resposta diz o tamanho de cada uma.'
  }
};

type WorktreeInput = z.infer<z.ZodObject<typeof worktreeFields>>;

function wishOf(task: string, input: WorktreeInput): WorktreeWish {
  return { task, branchName: input.branch, baseBranch: input.base, repositories: input.repositories, skipFolders: input.skip_folders };
}

function sizeText(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

/** Pastas que ficaram fora, com o tamanho e como trazer de volta. */
function skippedReport(skipped: ReadonlyArray<SkippedFolder> | undefined): object {
  if (!skipped || skipped.length === 0) {
    return {};
  }
  return {
    skipped: skipped.map((item) => ({ folder: item.path, size: sizeText(item.bytes) })),
    skipped_note: 'Essas pastas não foram baixadas só nesta worktree. Para trazer de volta: git sparse-checkout disable na pasta da worktree.'
  };
}

/** Avisos da criação (base do servidor sem atualizar...): repasse à pessoa em uma linha. */
function noticesReport(notices: ReadonlyArray<string> | undefined): object {
  return notices && notices.length > 0 ? { warnings: notices } : {};
}

function gatewayOf(context: ToolContext): TabsGateway {
  if (!context.tabs) {
    throw new Error('Abas e worktrees pelo MCP não estão disponíveis nesta sessão.');
  }
  return context.tabs;
}

async function createWorktree(args: unknown, context: ToolContext): Promise<string> {
  const input = createSchema.parse(args);
  const created = await gatewayOf(context).createWorktree(context.tabId, wishOf(input.task, input));
  return asJson({
    directory: created.directory,
    worktrees: created.checkouts.map((checkout) => ({ repository: checkout.repositoryPath, directory: checkout.directory, branch: checkout.branchName, base: checkout.baseBranch })),
    note: 'Gravada nesta aba (barra, Modificados e Recursos já mostram). Links e .env do projeto já aplicados; trabalhe na pasta acima.',
    ...skippedReport(created.skipped),
    ...noticesReport(created.notices)
  });
}

function folderOf(input: z.infer<typeof openSchema>): OpenTabFolderChoice {
  if (input.folder === 'worktree') {
    if (!input.worktree) {
      throw new Error('Com folder "worktree", diga em worktree o caminho de uma worktree desta aba.');
    }
    return { kind: 'worktree', directory: input.worktree };
  }
  if (input.folder === 'new_worktree') {
    if (!input.branch) {
      throw new Error('Com folder "new_worktree", diga em branch o nome da branch nova.');
    }
    return { kind: 'new_worktree', wish: wishOf(input.branch, input) };
  }
  return { kind: 'same' };
}

async function openTab(args: unknown, context: ToolContext): Promise<string> {
  const input = openSchema.parse(args);
  const opened = await gatewayOf(context).openTab(context.tabId, { title: input.title, prompt: input.prompt, folder: folderOf(input) });
  const { notices, ...rest } = opened;
  return asJson({
    ...rest,
    ...noticesReport(notices),
    note: opened.claudeStarted
      ? 'Aba aberta em segundo plano com o Claude já trabalhando no pedido. Não abra outra para o mesmo pedido; a pessoa acompanha entrando na aba.'
      : 'Aba aberta em segundo plano, mas o Claude dela não subiu: ele abre quando a pessoa entrar na aba (avise-a).'
  });
}

export const TAB_TOOLS: ReadonlyArray<McpTool> = [
  {
    name: 'create_worktree',
    description:
      'Cria uma worktree (branch nova) no projeto desta aba, em <projeto>/worktrees/<task>, fora do git, já com os links e o .env ' +
      'do projeto, e a grava nesta aba (barra, Modificados e Recursos passam a mostrá-la). A conversa continua aqui. ' +
      'Use sempre no lugar de git worktree add (negado pelo Bash). Falha no meio desfaz o que criou.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Nome da tarefa: vira a pasta e, sem branch, o nome da branch.' },
        branch: { type: 'string', description: 'Nome da branch nova (opcional; padrão o task).' },
        ...WORKTREE_PROPERTIES
      },
      required: ['task']
    },
    run: (args, context) => createWorktree(args, context)
  },
  {
    name: 'open_tab',
    description:
      'Abre UMA aba nova do Bento no projeto desta aba, em segundo plano (não troca a aba da pessoa), com um Claude próprio ' +
      'que já começa no pedido e tem navegador, editor e terminais da aba. Use só quando a pessoa pedir uma aba ("abre uma aba ' +
      'para isso", "joga numa aba nova"); pesquisa rápida que só devolve texto é subagente. folder: same (esta pasta, padrão), ' +
      'worktree (uma worktree desta aba, em worktree) ou new_worktree (cria a branch em branch para a aba nova).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Nome da aba (até 40 caracteres).' },
        prompt: { type: 'string', description: 'O que o Claude da aba nova deve fazer, completo: ele não vê esta conversa.' },
        folder: { type: 'string', enum: ['same', 'worktree', 'new_worktree'] },
        worktree: { type: 'string', description: 'Com folder worktree: caminho de uma worktree desta aba.' },
        branch: { type: 'string', description: 'Com folder new_worktree: nome da branch nova.' },
        ...WORKTREE_PROPERTIES
      },
      required: ['title', 'prompt']
    },
    run: (args, context) => openTab(args, context)
  }
];
