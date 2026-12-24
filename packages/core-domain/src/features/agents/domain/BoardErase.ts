import { foldText, textsOf, boundTexts } from './BoardDigest';
import { type SceneElement } from './FlowBoardLayout';
import { isReminderElement } from './ReminderBoardCards';

/** O que apagar: itens que contêm algum dos trechos (sem acento/maiúscula) ou tudo. */
export type BoardEraseRequest = { readonly filters: ReadonlyArray<string> } | { readonly all: true };

export interface BoardErasePlan {
  readonly removedIds: ReadonlyArray<string>;
  /** Começo do texto de cada item apagado: a resposta mostra o que saiu. */
  readonly removed: ReadonlyArray<string>;
}

const PREVIEW = 60;
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
/** Cartões de agente e de lembrete são do Bento: nunca saem por aqui (lembrete sai por `remove_reminder`). */
const isAgentCard = (item: SceneElement): boolean =>
  (item['customData'] as Record<string, unknown> | undefined)?.['bentoCard'] !== undefined || isReminderElement(item);
const boundTo = (binding: unknown): string => str((binding as { elementId?: unknown } | null | undefined)?.elementId);

/** Vai junto: o print do mesmo passo, o texto preso à caixa e as setas que saem ou chegam nela. */
function withAttached(visible: ReadonlyArray<SceneElement>, matched: ReadonlySet<string>): Set<string> {
  const ids = new Set(matched);
  const groups = new Set(visible.filter((item) => ids.has(str(item['id']))).flatMap((item) => (item['groupIds'] as string[] | undefined) ?? []));
  const add = (belongs: (item: SceneElement) => boolean): void => visible.filter(belongs).forEach((item) => ids.add(str(item['id'])));
  add((item) => item['type'] === 'image' && ((item['groupIds'] as string[] | undefined) ?? []).some((group) => groups.has(group)));
  add((item) => item['type'] === 'arrow' && (ids.has(boundTo(item['startBinding'])) || ids.has(boundTo(item['endBinding']))));
  add((item) => ids.has(str(item['containerId'])));
  return ids;
}

export function planBoardErase(elements: ReadonlyArray<SceneElement>, request: BoardEraseRequest): BoardErasePlan {
  const visible = elements.filter((item) => item['isDeleted'] !== true && !isAgentCard(item));
  const texts = [...textsOf(visible, boundTexts(visible)).values()];
  const needles = 'filters' in request ? request.filters.map((filter) => foldText(filter.trim())).filter(Boolean) : [];
  const found = 'all' in request ? texts : texts.filter((item) => needles.some((needle) => foldText(item.text).includes(needle)));
  const matched = new Set(('all' in request ? visible.map((item) => str(item['id'])) : found.map((item) => item.id)));
  return { removedIds: [...withAttached(visible, matched)], removed: found.map((item) => item.text.slice(0, PREVIEW)) };
}

/** Apaga como o Excalidraw apaga (marca e sobe a versão): o quadro aberto junta e o Ctrl+Z desfaz. */
export function markRemoved<T extends object>(elements: ReadonlyArray<T>, removedIds: ReadonlyArray<string>, now: number): T[] {
  const ids = new Set(removedIds);
  return elements.map((element) => {
    const current = element as T & { readonly id?: unknown; readonly version?: unknown };
    if (!ids.has(str(current.id))) {
      return element;
    }
    return { ...element, isDeleted: true, version: Number(current.version ?? 1) + 1, versionNonce: now % 2_000_000_000, updated: now };
  });
}
