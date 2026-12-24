import { describe, expect, it } from 'vitest';
import { type WorkspaceReminder } from '../../workspaces';
import { digestBoard } from './BoardDigest';
import { planBoardErase } from './BoardErase';
import { type SceneElement } from './FlowBoardLayout';
import { parseReminderBody, planReminderCards, REMINDER_AREA_ID, reminderElementId, reminderOf, renderReminderBody } from './ReminderBoardCards';
import { applyReminderCards, cardsUpToDate, reminderEditsFromBoard } from './ReminderBoardSync';

const reminder = (id: string, extra: Partial<WorkspaceReminder> = {}): WorkspaceReminder => ({ id, title: `Título ${id}`, done: false, createdAt: 'c', origin: { kind: 'person' }, ...extra });
const byId = (elements: ReadonlyArray<SceneElement>, id: string) => elements.find((element) => element['id'] === id);

describe('cartões dos lembretes no Quadro (R79)', () => {
  it('caixinha vira ☐/☑ e volta igual; o resto do texto fica', () => {
    const text = '- [ ] revisar\n  - [x] subir\nnota livre';
    expect(renderReminderBody(text)).toBe('☐ revisar\n  ☑ subir\nnota livre');
    expect(parseReminderBody(renderReminderBody(text))).toBe(text);
  });

  it('área "Lembretes" à esquerda do que existe, título e texto ligados pelo id do lembrete', () => {
    const existing = [{ id: 'x', type: 'rectangle', x: 100, y: 50, width: 10, height: 10 }];
    const patch = planReminderCards(existing, [reminder('a', { text: '- [ ] um' }), reminder('b')], 1);
    const area = byId(patch.elements, REMINDER_AREA_ID);
    expect(area).toMatchObject({ type: 'frame', name: 'Lembretes', y: 50, isDeleted: false });
    expect(Number(area?.['x'])).toBeLessThan(100 - 400);
    const title = byId(patch.elements, reminderElementId('a', 'title'));
    expect(title).toMatchObject({ originalText: 'Título a', frameId: REMINDER_AREA_ID, customData: { bentoReminder: { id: 'a', part: 'title' } } });
    expect(byId(patch.elements, reminderElementId('a', 'body'))?.['originalText']).toBe('☐ um');
    expect(byId(patch.elements, reminderElementId('b', 'body'))).toBeUndefined();
    expect(reminderOf(title ?? {})).toEqual({ id: 'a', part: 'title' });
    // Cópia colada (outro id com o mesmo customData) não é o cartão.
    expect(reminderOf({ ...title, id: 'copia' })).toBeNull();
    expect(digestBoard(patch.elements).items).toEqual(expect.arrayContaining(['Lembretes', 'Título a', '☐ um']));
  });

  it('concluído fica apagado e riscado, embaixo dos abertos; reaberto perde o risco', () => {
    const done = planReminderCards([], [reminder('a', { done: true }), reminder('b')], 1);
    expect(byId(done.elements, reminderElementId('a', 'card'))?.['opacity']).toBeLessThan(100);
    expect(byId(done.elements, reminderElementId('a', 'strike'))?.['type']).toBe('line');
    expect(Number(byId(done.elements, reminderElementId('a', 'card'))?.['y'])).toBeGreaterThan(Number(byId(done.elements, reminderElementId('b', 'card'))?.['y']));
    const scene = applyReminderCards([], done, 1);
    const reopened = planReminderCards(scene, [reminder('a'), reminder('b')], 2);
    expect(reopened.removedIds).toEqual([reminderElementId('a', 'strike')]);
  });

  it('substitui no lugar com versão maior, marca o que saiu e não toca no resto do quadro', () => {
    const other = { id: 'meu', type: 'text', text: 'Título a', x: 0, y: 0, version: 3 };
    const first = applyReminderCards([other], planReminderCards([other], [reminder('a'), reminder('b')], 1), 1);
    const second = planReminderCards(first, [reminder('a', { title: 'Novo' })], 2);
    const scene = applyReminderCards(first, second, 2);
    expect(byId(scene, 'meu')).toBe(other);
    expect(byId(scene, reminderElementId('a', 'title'))).toMatchObject({ originalText: 'Novo', version: 2 });
    expect(byId(scene, reminderElementId('b', 'card'))?.['isDeleted']).toBe(true);
    expect(scene.filter((element) => element['id'] === reminderElementId('a', 'card'))).toHaveLength(1);
    expect(cardsUpToDate(scene, planReminderCards(scene, [reminder('a', { title: 'Novo' })], 3))).toBe(true);
    // Sem lembrete nenhum, a área sai também.
    const empty = applyReminderCards(scene, planReminderCards(scene, [], 4), 4);
    expect(byId(empty, REMINDER_AREA_ID)?.['isDeleted']).toBe(true);
  });

  it('apagar do quadro por texto nunca leva o cartão de lembrete', () => {
    const scene = applyReminderCards([], planReminderCards([], [reminder('a')], 1), 1);
    expect(planBoardErase(scene, { filters: ['Título'] }).removedIds).toEqual([]);
    expect(planBoardErase(scene, { all: true }).removedIds).toEqual([]);
  });

  it('quadro → lembrete: título e texto editados no cartão; apagado ou vazio não muda nada', () => {
    const list = [reminder('a', { text: '- [ ] um' }), reminder('b')];
    const scene = applyReminderCards([], planReminderCards([], list, 1), 1);
    expect(reminderEditsFromBoard(scene, list)).toEqual([]);
    const edited = scene.map((element) => {
      if (element['id'] === reminderElementId('a', 'body')) {
        return { ...element, originalText: '☑ um\n☐ dois' };
      }
      if (element['id'] === reminderElementId('b', 'title')) {
        return { ...element, originalText: 'Outro título' };
      }
      return element['id'] === reminderElementId('a', 'title') ? { ...element, isDeleted: true, originalText: '' } : element;
    });
    expect(reminderEditsFromBoard(edited, list)).toEqual([
      { id: 'a', text: '- [x] um\n- [ ] dois' },
      { id: 'b', title: 'Outro título' }
    ]);
  });
});
