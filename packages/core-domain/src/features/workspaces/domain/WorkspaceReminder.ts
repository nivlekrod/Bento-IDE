import { err, ok, type Result } from '../../../shared';
import { InvalidReminderError, ReminderLimitError, ReminderNotFoundError } from './WorkspaceErrors';

/** Lembrete do workspace (R79): título curto (a tag do ícone), texto opcional com `- [ ]`/`- [x]`, feito ou não. */
export const MAX_REMINDER_TITLE = 40;
export const MAX_REMINDER_TEXT = 2000;
export const MAX_REMINDERS = 30;
/** Id seguro para virar parte do id de um elemento do Quadro. */
export const REMINDER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Quem criou: a pessoa (ícone) ou o Claude de uma aba (MCP, pelo nome da aba). */
export type ReminderOrigin = { readonly kind: 'person' } | { readonly kind: 'claude'; readonly tabName: string };

export interface WorkspaceReminder {
  readonly id: string;
  readonly title: string;
  readonly text?: string;
  readonly done: boolean;
  readonly createdAt: string;
  readonly origin: ReminderOrigin;
}

/** Gravado antes (tag de texto) ou agora (item): o registro lê os dois. */
export type StoredReminder = string | WorkspaceReminder;

export interface ReminderDraft {
  readonly id: string;
  readonly title: string;
  readonly text?: string | undefined;
  readonly createdAt: string;
  readonly origin: ReminderOrigin;
}

export interface ReminderPatch {
  readonly title?: string | undefined;
  readonly text?: string | undefined;
  readonly done?: boolean | undefined;
}

/** Uma linha, espaços colapsados, até 40 caracteres. */
export function cleanReminderTitle(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_REMINDER_TITLE).trim();
}

/** Várias linhas (quebra do Windows vira `\n`), sem linhas vazias nas pontas, até 2000 caracteres. */
export function cleanReminderText(raw: string): string {
  return raw.replace(/\r\n?/g, '\n').replace(/^\s*\n/, '').trimEnd().slice(0, MAX_REMINDER_TEXT).trimEnd();
}

/** Id fixo da tag antiga (mesmo título → mesmo id em toda leitura), para o cartão do Quadro não mudar. */
export function legacyReminderId(title: string): string {
  let hash = 0x811c9dc5;
  for (const char of title.toLocaleLowerCase()) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  }
  return `tag-${hash.toString(36)}`;
}

function fromStored(stored: StoredReminder, fallbackCreatedAt: string): WorkspaceReminder | null {
  if (typeof stored === 'string') {
    const title = cleanReminderTitle(stored);
    return title ? { id: legacyReminderId(title), title, done: false, createdAt: fallbackCreatedAt, origin: { kind: 'person' } } : null;
  }
  const title = cleanReminderTitle(stored.title);
  if (!title || !REMINDER_ID.test(stored.id)) {
    return null;
  }
  const text = cleanReminderText(stored.text ?? '');
  return { id: stored.id, title, ...(text ? { text } : {}), done: stored.done, createdAt: stored.createdAt || fallbackCreatedAt, origin: stored.origin };
}

/**
 * Migração e limpeza: tag antiga vira item com o título e sem texto (nada se perde); sem título
 * ou id inválido sai; id repetido fica só o primeiro; no máximo 30.
 */
export function normalizeReminders(list: ReadonlyArray<StoredReminder>, fallbackCreatedAt: string): WorkspaceReminder[] {
  const seen = new Set<string>();
  const result: WorkspaceReminder[] = [];
  for (const stored of list) {
    const reminder = fromStored(stored, fallbackCreatedAt);
    if (reminder && !seen.has(reminder.id)) {
      seen.add(reminder.id);
      result.push(reminder);
    }
  }
  return result.slice(0, MAX_REMINDERS);
}

export function addReminder(list: ReadonlyArray<WorkspaceReminder>, draft: ReminderDraft): Result<WorkspaceReminder, InvalidReminderError | ReminderLimitError> {
  if (list.length >= MAX_REMINDERS) {
    return err(new ReminderLimitError(MAX_REMINDERS));
  }
  const title = cleanReminderTitle(draft.title);
  if (!title) {
    return err(new InvalidReminderError('O lembrete precisa de um título.'));
  }
  if (!REMINDER_ID.test(draft.id)) {
    return err(new InvalidReminderError('Id de lembrete inválido.'));
  }
  const text = cleanReminderText(draft.text ?? '');
  return ok({ id: draft.id, title, ...(text ? { text } : {}), done: false, createdAt: draft.createdAt, origin: draft.origin });
}

export function updateReminder(
  list: ReadonlyArray<WorkspaceReminder>,
  id: string,
  patch: ReminderPatch
): Result<WorkspaceReminder, InvalidReminderError | ReminderNotFoundError> {
  const current = list.find((reminder) => reminder.id === id);
  if (!current) {
    return err(new ReminderNotFoundError(id));
  }
  const title = patch.title === undefined ? current.title : cleanReminderTitle(patch.title);
  if (!title) {
    return err(new InvalidReminderError('O lembrete precisa de um título.'));
  }
  const text = patch.text === undefined ? (current.text ?? '') : cleanReminderText(patch.text);
  const { id: same, createdAt, origin } = current;
  return ok({ id: same, title, ...(text ? { text } : {}), done: patch.done ?? current.done, createdAt, origin });
}
