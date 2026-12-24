import { z } from 'zod';
import { MAX_REMINDER_TEXT, MAX_REMINDER_TITLE, REMINDER_ID, type WorkspaceReminder } from '@bento/core-domain';
import { type McpTool, type RemindersGateway, type ToolContext } from '../ToolTypes';
import { asJson } from './ToolHelpers';

const PREVIEW = 60;
const id = z.string().regex(REMINDER_ID, 'id do list_reminders');
const title = z.string().trim().min(1).max(MAX_REMINDER_TITLE);
const text = z.string().max(MAX_REMINDER_TEXT);
const addSchema = z.object({ title, text: text.optional() }).strict();
const updateSchema = z
  .object({ id, title: title.optional(), text: text.optional(), done: z.boolean().optional() })
  .strict()
  .refine((input) => input.title !== undefined || input.text !== undefined || input.done !== undefined, 'Mande title, text ou done.');
const listSchema = z.object({ done: z.boolean().optional() }).strict();
const removeSchema = z.object({ id }).strict();

function gateway(context: ToolContext): RemindersGateway {
  if (!context.recordings.reminders) {
    throw new Error('Lembretes indisponíveis.');
  }
  return context.recordings.reminders;
}

/** Resposta curta: o começo do texto basta para achar o lembrete. */
function short(reminder: WorkspaceReminder): Record<string, unknown> {
  const preview = reminder.text ? reminder.text.replace(/\s+/g, ' ').slice(0, PREVIEW) : '';
  return { id: reminder.id, title: reminder.title, ...(reminder.done ? { done: true } : {}), ...(preview ? { text: preview } : {}) };
}

async function addReminder(args: unknown, context: ToolContext): Promise<string> {
  const input = addSchema.parse(args);
  const created = await gateway(context).add(context.tabId, input);
  return asJson({ id: created.id, title: created.title, board: 'cartão na área Lembretes do Quadro' });
}

async function updateReminder(args: unknown, context: ToolContext): Promise<string> {
  const { id: reminderId, ...patch } = updateSchema.parse(args);
  return asJson(short(await gateway(context).update(context.tabId, reminderId, patch)));
}

async function listReminders(args: unknown, context: ToolContext): Promise<string> {
  const { done } = listSchema.parse(args);
  const all = await gateway(context).list(context.tabId);
  const shown = done === undefined ? all : all.filter((reminder) => reminder.done === done);
  const open = all.filter((reminder) => !reminder.done).length;
  return asJson({ open, done: all.length - open, reminders: shown.map(short) });
}

async function removeReminder(args: unknown, context: ToolContext): Promise<string> {
  const removed = await gateway(context).remove(context.tabId, removeSchema.parse(args).id);
  return asJson({ removed: removed.title });
}

const TEXT_HINT = 'Várias linhas; "- [ ]" e "- [x]" viram ☐/☑ no cartão.';

export const REMINDER_TOOLS: ReadonlyArray<McpTool> = [
  {
    name: 'add_reminder',
    description:
      'Cria um lembrete no workspace da aba: tag no ícone de lembretes e cartão na área "Lembretes" do Quadro. ' +
      'Use para pendência que a pessoa quer lembrar depois; anotação solta vai no write_on_board.',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string', description: `Até ${MAX_REMINDER_TITLE} caracteres.` }, text: { type: 'string', description: TEXT_HINT } },
      required: ['title']
    },
    run: (args, context) => addReminder(args, context)
  },
  {
    name: 'update_reminder',
    description: 'Edita um lembrete do workspace da aba pelo id (list_reminders): título, texto ou done (concluído fica riscado).',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, title: { type: 'string' }, text: { type: 'string', description: `${TEXT_HINT} Manda o texto inteiro.` }, done: { type: 'boolean' } },
      required: ['id']
    },
    run: (args, context) => updateReminder(args, context)
  },
  {
    name: 'list_reminders',
    description: 'Lista os lembretes do workspace da aba: id, título, se está feito e o começo do texto. done filtra.',
    inputSchema: { type: 'object', properties: { done: { type: 'boolean' } } },
    run: (args, context) => listReminders(args, context)
  },
  {
    name: 'remove_reminder',
    description: 'Remove um lembrete (e o cartão dele no Quadro) pelo id. Só quando pedirem para remover; para fechar, update_reminder done.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    run: (args, context) => removeReminder(args, context)
  }
];
