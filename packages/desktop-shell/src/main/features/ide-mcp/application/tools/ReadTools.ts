import { z } from 'zod';
import { baseName } from '@bento/core-domain';
import { NO_ARGS_SCHEMA, type McpTool, type ToolContext } from '../ToolTypes';
import { asJson, relativeOrNull } from './ToolHelpers';

const positionSchema = z.object({ line: z.number(), column: z.number() });
const activeEditorSchema = z
  .object({
    path: z.string(),
    languageId: z.string(),
    line: z.number(),
    column: z.number(),
    selectionStart: positionSchema,
    selectionEnd: positionSchema
  })
  .nullable();
const openFilesSchema = z.array(z.object({ path: z.string(), dirty: z.boolean(), active: z.boolean() }));
const selectionSchema = z
  .object({ path: z.string(), start: positionSchema, end: positionSchema, text: z.string() })
  .nullable();
const contentSchema = z
  .object({ path: z.string(), languageId: z.string(), dirty: z.boolean(), content: z.string(), truncated: z.boolean() })
  .nullable();
const diagnosticsSchema = z.array(
  z.object({
    path: z.string(),
    severity: z.enum(['error', 'warning', 'information', 'hint']),
    message: z.string(),
    line: z.number(),
    column: z.number(),
    source: z.string().optional(),
    code: z.union([z.string(), z.number()]).optional()
  })
);
const diagnosticsArgs = z.object({ path: z.string().max(4096).optional() });

async function activeEditor(context: ToolContext) {
  const editor = activeEditorSchema.parse(await context.bridge.call(context.tabId, 'getActiveEditor', {}));
  const relative = editor ? relativeOrNull(context, editor.path) : null;
  return editor && relative ? { ...editor, path: relative } : null;
}

async function getActiveEditor(context: ToolContext): Promise<string> {
  const editor = await activeEditor(context);
  return asJson(editor ? { active: true, ...editor } : { active: false });
}

async function getCursorPosition(context: ToolContext): Promise<string> {
  const editor = await activeEditor(context);
  return asJson(editor ? { path: editor.path, line: editor.line, column: editor.column } : { active: false });
}

async function listOpenFiles(context: ToolContext) {
  const files = openFilesSchema.parse(await context.bridge.call(context.tabId, 'getOpenFiles', {}));
  return files.flatMap((file) => {
    const relative = relativeOrNull(context, file.path);
    return relative ? [{ path: relative, dirty: file.dirty, active: file.active }] : [];
  });
}

async function selectionOf(context: ToolContext) {
  const selection = selectionSchema.parse(await context.bridge.call(context.tabId, 'getSelection', {}));
  const relative = selection ? relativeOrNull(context, selection.path) : null;
  return selection && relative ? { ...selection, path: relative } : null;
}

async function getEditorSelection(context: ToolContext): Promise<string> {
  return asJson((await selectionOf(context)) ?? { active: false });
}

async function getActiveFileContent(context: ToolContext): Promise<string> {
  const file = contentSchema.parse(await context.bridge.call(context.tabId, 'getActiveFileContent', {}));
  const relative = file ? relativeOrNull(context, file.path) : null;
  if (!file || !relative) {
    return asJson({ active: false });
  }
  return asJson({ ...file, path: relative });
}

export async function listDiagnostics(context: ToolContext, filterPath?: string) {
  const all = diagnosticsSchema.parse(await context.bridge.call(context.tabId, 'getDiagnostics', {}));
  return all.flatMap((item) => {
    const relative = relativeOrNull(context, item.path);
    return relative && (!filterPath || relative === filterPath) ? [{ ...item, path: relative }] : [];
  });
}

async function getWorkspaceContext(context: ToolContext): Promise<string> {
  const [editor, files, diagnostics, selection] = await Promise.all([
    activeEditor(context),
    listOpenFiles(context),
    listDiagnostics(context),
    selectionOf(context).catch(() => null)
  ]);
  const counts = { error: 0, warning: 0, information: 0, hint: 0 };
  diagnostics.forEach((item) => (counts[item.severity] += 1));
  return asJson({
    workspaceName: baseName(context.workspaceDirectory),
    activeFile: editor?.path ?? null,
    cursor: editor ? { line: editor.line, column: editor.column } : null,
    selection: selection && selection.text.length > 0 ? selection : null,
    openFiles: files,
    diagnostics: counts
  });
}

export const READ_TOOLS: ReadonlyArray<McpTool> = [
  {
    name: 'get_active_editor',
    description: 'Informa o arquivo ativo no editor do IDE (caminho relativo, linguagem, cursor e seleção).',
    inputSchema: NO_ARGS_SCHEMA,
    run: (_args, context) => getActiveEditor(context)
  },
  {
    name: 'get_open_files',
    description: 'Lista os arquivos abertos no editor do IDE, com indicação de alterações não salvas.',
    inputSchema: NO_ARGS_SCHEMA,
    run: async (_args, context) => asJson(await listOpenFiles(context))
  },
  {
    name: 'get_editor_selection',
    description: 'Devolve o texto selecionado no editor ativo, com o intervalo da seleção.',
    inputSchema: NO_ARGS_SCHEMA,
    run: (_args, context) => getEditorSelection(context)
  },
  {
    name: 'get_cursor_position',
    description: 'Devolve a posição do cursor (linha e coluna, começando em 1) no editor ativo.',
    inputSchema: NO_ARGS_SCHEMA,
    run: (_args, context) => getCursorPosition(context)
  },
  {
    name: 'get_active_file_content',
    description: 'Devolve o conteúdo do arquivo ativo como está no editor (inclui alterações não salvas).',
    inputSchema: NO_ARGS_SCHEMA,
    run: (_args, context) => getActiveFileContent(context)
  },
  {
    name: 'get_workspace_context',
    description: 'O que a pessoa está vendo, numa chamada só: arquivo ativo, cursor, texto selecionado, arquivos abertos e contagem de erros. Use antes das ferramentas avulsas de editor.',
    inputSchema: NO_ARGS_SCHEMA,
    run: (_args, context) => getWorkspaceContext(context)
  },
  {
    name: 'get_diagnostics',
    description: 'Lista erros e avisos do IDE (problemas), de um arquivo ou de todos os arquivos da pasta.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Caminho relativo (opcional).' } }
    },
    run: async (args, context) => {
      const { path } = diagnosticsArgs.parse(args);
      return asJson(await listDiagnostics(context, path));
    }
  }
];
