import { describe, expect, it } from 'vitest';
import { Workspace } from './Workspace';
import {
  addReminder,
  legacyReminderId,
  MAX_REMINDERS,
  normalizeReminders,
  updateReminder,
  type WorkspaceReminder
} from './WorkspaceReminder';

const person = { kind: 'person' } as const;
const item = (id: string, title = id): WorkspaceReminder => ({ id, title, done: false, createdAt: 'c', origin: person });

describe('lembrete do workspace (R79)', () => {
  it('migra a tag antiga: vira item com o título, sem texto, id fixo e data do workspace', () => {
    const list = normalizeReminders(['  revisar   PR ', 'Revisar pr', '', 'x'.repeat(50)], '2026-01-01');
    expect(list).toHaveLength(2);
    expect(list[0]).toEqual({ id: legacyReminderId('revisar PR'), title: 'revisar PR', done: false, createdAt: '2026-01-01', origin: person });
    expect(list[1]?.title).toBe('x'.repeat(40));
    // Mesma tag, mesmo id em toda leitura (o cartão do Quadro fica ligado a ele).
    expect(normalizeReminders(['revisar PR'], 'outra')[0]?.id).toBe(list[0]?.id);
  });

  it('lê o formato antigo e o novo juntos no registro, sem perder nada', () => {
    const rehydrated = Workspace.rehydrate({ id: 'w', name: 'w', projects: [], createdAt: 'c', reminders: ['deploy', { ...item('r1', 'PR'), text: '- [ ] a' }] });
    expect(rehydrated.ok && rehydrated.value.reminders.map((reminder) => reminder.title)).toEqual(['deploy', 'PR']);
    expect(rehydrated.ok && rehydrated.value.toSnapshot().reminders?.[1]?.text).toBe('- [ ] a');
  });

  it('limpa: sem título ou com id inválido sai, id repetido fica o primeiro, no máximo 30', () => {
    const many = Array.from({ length: 40 }, (_, at) => item(`r${at}`));
    expect(normalizeReminders(many, 'c')).toHaveLength(MAX_REMINDERS);
    expect(normalizeReminders([item('a'), item('a', 'outro'), item('../x'), item('b', '   ')], 'c').map((reminder) => reminder.title)).toEqual(['a']);
  });

  it('criar: título até 40 numa linha, texto até 2000 com várias linhas e limite de 30', () => {
    const created = addReminder([], { id: 'n1', title: 'Revisar\n  o PR', text: '- [ ] a\r\n- [x] b\n\n', createdAt: 't', origin: { kind: 'claude', tabName: 'Aba 2' } });
    expect(created.ok && created.value).toEqual({ id: 'n1', title: 'Revisar o PR', text: '- [ ] a\n- [x] b', done: false, createdAt: 't', origin: { kind: 'claude', tabName: 'Aba 2' } });
    const long = addReminder([], { id: 'n2', title: 't', text: 'y'.repeat(3000), createdAt: 't', origin: person });
    expect(long.ok && long.value.text?.length).toBe(2000);
    expect(addReminder([], { id: 'n3', title: '  ', createdAt: 't', origin: person }).ok).toBe(false);
    const full = Array.from({ length: MAX_REMINDERS }, (_, at) => item(`r${at}`));
    const refused = addReminder(full, { id: 'n4', title: 'mais um', createdAt: 't', origin: person });
    expect(!refused.ok && refused.error.code).toBe('REMINDER_LIMIT');
  });

  it('editar: muda só o que veio, texto vazio tira o texto, título vazio e id desconhecido são recusados', () => {
    const list = [{ ...item('r1', 'PR'), text: 'antes' }];
    const done = updateReminder(list, 'r1', { done: true });
    expect(done.ok && done.value).toEqual({ ...list[0], done: true });
    const noText = updateReminder(list, 'r1', { text: '' });
    expect(noText.ok && 'text' in noText.value).toBe(false);
    expect(updateReminder(list, 'r1', { title: ' ' }).ok).toBe(false);
    const missing = updateReminder(list, 'zz', { done: true });
    expect(!missing.ok && missing.error.code).toBe('REMINDER_NOT_FOUND');
  });
});
