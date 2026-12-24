import { type WorkspaceReminder } from '../../workspaces';
import { type SceneElement } from './FlowBoardLayout';
import { parseReminderBody, reminderOf, type ReminderCardsPatch, renderReminderBody } from './ReminderBoardCards';

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** Grava o plano na cena: substitui no lugar (mesmo id), acrescenta o que é novo e marca o que saiu. */
export function applyReminderCards(existing: ReadonlyArray<SceneElement>, patch: ReminderCardsPatch, now: number): SceneElement[] {
  const byId = new Map(patch.elements.map((element) => [str(element['id']), element]));
  const removed = new Set(patch.removedIds);
  const replaced = existing.map((element) => {
    const id = str(element['id']);
    const next = byId.get(id);
    byId.delete(id);
    if (next) {
      // O índice de ordem do Excalidraw fica o que já estava.
      return { ...next, ...(element['index'] !== undefined ? { index: element['index'] } : {}) };
    }
    return removed.has(id) ? { ...element, isDeleted: true, version: num(element['version'], 1) + 1, updated: now } : element;
  });
  return [...replaced, ...byId.values()];
}

type BoardEdit = { readonly title?: string; readonly text?: string };

interface EditablePart {
  /** O cartão ainda mostra o que o Bento escreveu (nada a voltar). */
  readonly same: (written: string, reminder: WorkspaceReminder) => boolean;
  readonly edit: (written: string) => BoardEdit;
}

const EDITABLE: Partial<Record<string, EditablePart>> = {
  title: { same: (written, reminder) => written.replace(/\s+/g, ' ').trim() === reminder.title, edit: (written) => ({ title: written }) },
  body: {
    same: (written, reminder) => written.trimEnd() === renderReminderBody(reminder.text ?? '').trimEnd(),
    edit: (written) => ({ text: parseReminderBody(written) })
  }
};

/** O que o elemento do cartão diz de diferente do lembrete (título ou texto), ou nada. */
function editOf(element: SceneElement, byId: ReadonlyMap<string, WorkspaceReminder>): { readonly id: string; readonly edit: BoardEdit } | null {
  const link = element['isDeleted'] === true ? null : reminderOf(element);
  const reminder = link ? byId.get(link.id) : undefined;
  const part = link ? EDITABLE[link.part] : undefined;
  const written = (str(element['originalText']) || str(element['text'])).replace(/\r\n?/g, '\n');
  if (!reminder || !part || !written.trim() || part.same(written, reminder)) {
    return null;
  }
  return { id: reminder.id, edit: part.edit(written) };
}

/**
 * Quadro → lembrete: título ou texto editados no cartão (só o elemento com o id do cartão, ligado
 * pelo id do lembrete). Cartão apagado ou texto vazio não muda nada (remover é só pelo ícone ou MCP).
 */
export function reminderEditsFromBoard(elements: ReadonlyArray<SceneElement>, reminders: ReadonlyArray<WorkspaceReminder>): Array<{ readonly id: string } & BoardEdit> {
  const byId = new Map(reminders.map((reminder) => [reminder.id, reminder]));
  const edits = new Map<string, BoardEdit>();
  for (const found of elements.map((element) => editOf(element, byId))) {
    if (found) {
      edits.set(found.id, { ...edits.get(found.id), ...found.edit });
    }
  }
  return [...edits].map(([id, edit]) => ({ id, ...edit }));
}

const COMPARED = ['x', 'y', 'isDeleted', 'opacity', 'originalText', 'frameId', 'backgroundColor', 'name'] as const;

/** O quadro já mostra isso (o que o Excalidraw mede sozinho, como a altura do texto, não conta). */
export function cardsUpToDate(existing: ReadonlyArray<SceneElement>, patch: ReminderCardsPatch): boolean {
  const byId = new Map(existing.map((element) => [str(element['id']), element]));
  const same = (next: SceneElement): boolean => {
    const current = byId.get(str(next['id']));
    const keys = next['type'] === 'text' ? COMPARED : [...COMPARED, 'width', 'height'];
    return current !== undefined && (current['isDeleted'] === true) === (next['isDeleted'] === true) && keys.every((key) => JSON.stringify(current[key]) === JSON.stringify(next[key]));
  };
  return patch.removedIds.length === 0 && patch.elements.every(same);
}
