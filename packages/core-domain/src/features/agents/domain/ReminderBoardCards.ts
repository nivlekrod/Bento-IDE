import { type WorkspaceReminder } from '../../workspaces';
import { type FlowBox, type SceneElement, CARD_FILL, sceneElement, textElement } from './FlowBoardLayout';
import { wrapText } from './FlowBoardScene';

/**
 * Cartões dos lembretes no Quadro (R79): área fixa "Lembretes" (moldura do Excalidraw), um cartão por
 * lembrete ligado pelo id dele (id do elemento e `customData.bentoReminder`), nunca pelo texto.
 */
export const REMINDER_AREA_ID = 'bento-reminders';
const PREFIX = 'bento-reminder-';
export type ReminderPart = 'card' | 'title' | 'body' | 'strike';

const AREA = { width: 400, pad: 20, gapLeft: 160, gapY: 16 } as const;
const CARD_WIDTH = AREA.width - 2 * AREA.pad;
const INNER = CARD_WIDTH - 28;
const TITLE = { font: 20, line: 25, chars: 28, family: 7 } as const;
const BODY = { font: 16, line: 20, chars: 36, family: 6 } as const;
const DONE_OPACITY = 35;

export function reminderElementId(reminderId: string, part: ReminderPart): string {
  return `${PREFIX}${reminderId}-${part}`;
}

const BOX_LINE = /^(\s*)[-*+]\s+\[( |x|X)\]\s?(.*)$/;
const GLYPH_LINE = /^(\s*)([☐☑])\s?(.*)$/;

/** `- [ ]` vira ☐ e `- [x]` vira ☑; o resto do texto fica como está. */
export function renderReminderBody(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const box = BOX_LINE.exec(line);
      return box ? `${box[1] ?? ''}${box[2] === ' ' ? '☐' : '☑'} ${box[3] ?? ''}` : line;
    })
    .join('\n');
}

/** O caminho de volta (texto editado no Quadro): ☐ vira `- [ ]` e ☑ vira `- [x]`. */
export function parseReminderBody(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const glyph = GLYPH_LINE.exec(line);
      return glyph ? `${glyph[1] ?? ''}- [${glyph[2] === '☐' ? ' ' : 'x'}] ${glyph[3] ?? ''}` : line;
    })
    .join('\n');
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** Lembrete a que o elemento pertence, só se o id do elemento for o do cartão (cópia colada não conta). */
export function reminderOf(element: SceneElement): { readonly id: string; readonly part: ReminderPart } | null {
  const data = (element['customData'] as Record<string, unknown> | undefined)?.['bentoReminder'] as Record<string, unknown> | undefined;
  const id = str(data?.['id']);
  const part = str(data?.['part']) as ReminderPart;
  return id && element['id'] === reminderElementId(id, part) ? { id, part } : null;
}

export function isReminderElement(element: SceneElement): boolean {
  const data = element['customData'] as Record<string, unknown> | undefined;
  return data?.['bentoReminder'] !== undefined || data?.['bentoReminderArea'] !== undefined;
}

/** Área nova: à esquerda de tudo, no topo; a que já existe fica onde a pessoa deixou. */
function areaOrigin(existing: ReadonlyArray<SceneElement>): { x: number; y: number } {
  const area = existing.find((element) => element['id'] === REMINDER_AREA_ID);
  if (area) {
    return { x: num(area['x'], 0), y: num(area['y'], 0) };
  }
  const visible = existing.filter((element) => element['isDeleted'] !== true && !isReminderElement(element));
  if (visible.length === 0) {
    return { x: 0, y: 0 };
  }
  const left = Math.min(...visible.map((element) => num(element['x'], 0)));
  const top = Math.min(...visible.map((element) => num(element['y'], 0)));
  return { x: left - AREA.width - AREA.gapLeft, y: top };
}

interface CardLayout {
  readonly reminder: WorkspaceReminder;
  readonly box: FlowBox;
  readonly title: string;
  readonly body: string;
}

function linesOf(text: string): number {
  return text ? text.split('\n').length : 0;
}

function layoutCards(reminders: ReadonlyArray<WorkspaceReminder>, origin: { x: number; y: number }): CardLayout[] {
  // Abertos primeiro, concluídos embaixo (riscados e apagados, sem sumir).
  const ordered = [...reminders.filter((item) => !item.done), ...reminders.filter((item) => item.done)];
  let top = origin.y + AREA.pad;
  return ordered.map((reminder) => {
    const title = wrapText(reminder.title, TITLE.chars);
    const body = reminder.text ? wrapText(renderReminderBody(reminder.text), BODY.chars) : '';
    const height = 24 + linesOf(title) * TITLE.line + (body ? 8 + linesOf(body) * BODY.line : 0);
    const box = { x: origin.x + AREA.pad, y: top, width: CARD_WIDTH, height };
    top += height + AREA.gapY;
    return { reminder, box, title, body };
  });
}

/** Mesmo id do que já está no quadro: versão maior, para substituir. */
function stamped(element: SceneElement, versions: ReadonlyMap<string, number>): SceneElement {
  const previous = versions.get(str(element['id']));
  return previous === undefined ? element : { ...element, version: previous + 1 };
}

function cardElements(card: CardLayout, now: number): SceneElement[] {
  const { reminder, box } = card;
  const group = `${PREFIX}${reminder.id}`;
  const common = (part: ReminderPart) => ({
    groupIds: [group],
    frameId: REMINDER_AREA_ID,
    opacity: reminder.done ? DONE_OPACITY : 100,
    customData: { bentoReminder: { id: reminder.id, part } }
  });
  const titleBox = { x: box.x + 14, y: box.y + 12, width: INNER, height: linesOf(card.title) * TITLE.line };
  const elements: SceneElement[] = [
    sceneElement('rectangle', { id: reminderElementId(reminder.id, 'card'), box, now }, { ...common('card'), backgroundColor: CARD_FILL, strokeWidth: 1, roundness: { type: 3 } }),
    textElement({ id: reminderElementId(reminder.id, 'title'), box: titleBox, now }, card.title, {
      ...common('title'),
      originalText: reminder.title,
      fontSize: TITLE.font,
      fontFamily: TITLE.family,
      textAlign: 'left',
      verticalAlign: 'top',
      autoResize: false
    })
  ];
  if (card.body) {
    const bodyBox = { x: titleBox.x, y: titleBox.y + titleBox.height + 8, width: INNER, height: linesOf(card.body) * BODY.line };
    const original = renderReminderBody(reminder.text ?? '');
    elements.push(textElement({ id: reminderElementId(reminder.id, 'body'), box: bodyBox, now }, card.body, {
      ...common('body'),
      originalText: original,
      fontFamily: BODY.family,
      textAlign: 'left',
      verticalAlign: 'top',
      autoResize: false
    }));
  }
  if (reminder.done) {
    const firstLine = card.title.split('\n')[0] ?? '';
    const width = Math.min(INNER, firstLine.length * TITLE.font * 0.55);
    const strikeBox = { x: titleBox.x, y: titleBox.y + TITLE.line / 2, width, height: 0 };
    elements.push(sceneElement('line', { id: reminderElementId(reminder.id, 'strike'), box: strikeBox, now }, { ...common('strike'), points: [[0, 0], [width, 0]], lastCommittedPoint: null, startArrowhead: null, endArrowhead: null }));
  }
  return elements;
}

export interface ReminderCardsPatch {
  /** Elementos a pôr ou substituir (mesmo id): área e cartões. */
  readonly elements: ReadonlyArray<SceneElement>;
  /** Elementos dos lembretes que saíram (ou partes que não existem mais, como o risco de um reaberto). */
  readonly removedIds: ReadonlyArray<string>;
}

/** Cartões do jeito que os lembretes estão agora; nada fora da área "Lembretes" é tocado. */
export function planReminderCards(existing: ReadonlyArray<SceneElement>, reminders: ReadonlyArray<WorkspaceReminder>, now: number): ReminderCardsPatch {
  const versions = new Map(existing.map((element) => [str(element['id']), num(element['version'], 1)]));
  const origin = areaOrigin(existing);
  const cards = layoutCards(reminders, origin);
  const elements = cards.flatMap((card) => cardElements(card, now));
  const bottom = cards.reduce((lowest, card) => Math.max(lowest, card.box.y + card.box.height), origin.y + AREA.pad);
  const hasArea = existing.some((element) => element['id'] === REMINDER_AREA_ID && element['isDeleted'] !== true);
  if (cards.length > 0 || hasArea) {
    const areaBox = { x: origin.x, y: origin.y, width: AREA.width, height: Math.max(120, bottom - origin.y + AREA.pad) };
    elements.push(sceneElement('frame', { id: REMINDER_AREA_ID, box: areaBox, now }, { name: 'Lembretes', strokeWidth: 1, customData: { bentoReminderArea: 1 }, isDeleted: cards.length === 0 }));
  }
  const keep = new Set(elements.filter((element) => element['isDeleted'] !== true).map((element) => str(element['id'])));
  const removedIds = existing
    .filter((element) => element['isDeleted'] !== true && reminderOf(element) !== null && !keep.has(str(element['id'])))
    .map((element) => str(element['id']));
  return { elements: elements.map((element) => stamped(element, versions)), removedIds };
}
