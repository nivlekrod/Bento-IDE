import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type WorkspaceReminder } from '@bento/core-domain';
import { ReminderDetail } from './ReminderDetail';
import { ReminderList } from './ReminderList';
import { WorkspaceReminders } from './WorkspaceReminders';

const reminder = (id: string, extra: Partial<WorkspaceReminder> = {}): WorkspaceReminder => ({ id, title: id, done: false, createdAt: 'c', origin: { kind: 'person' }, ...extra });
const noop = () => undefined;

describe('lembretes do workspace (R79)', () => {
  it('só ícone; a bolinha e o título contam só os abertos', () => {
    const pending = renderToStaticMarkup(<WorkspaceReminders workspaceId="w" workspaceName="boss" reminders={[reminder('revisar PR'), reminder('deploy'), reminder('velho', { done: true })]} />);
    expect(pending).toContain('data-testid="reminders-dot-boss"');
    expect(pending).toContain('title="Pendente: revisar PR, deploy"');
    const onlyDone = renderToStaticMarkup(<WorkspaceReminders workspaceId="w" workspaceName="boss" reminders={[reminder('velho', { done: true })]} />);
    expect(onlyDone).not.toContain('reminders-dot-boss');
    const empty = renderToStaticMarkup(<WorkspaceReminders workspaceId="w" workspaceName="boss" reminders={undefined} />);
    expect(empty).toContain('title="Lembretes"');
  });

  it('lista: abertos com o começo do texto; concluídos recolhidos e riscados quando abertos', () => {
    const list = [reminder('PR', { text: '- [ ] revisar\n- [x] testes' }), reminder('velho', { done: true })];
    const closed = renderToStaticMarkup(<ReminderList reminders={list} onSelect={noop} onAdd={noop} onRemove={noop} />);
    expect(closed).toContain('- [ ] revisar');
    expect(closed).toContain('Concluídos (1)');
    expect(closed).not.toContain('>velho<');
    const open = renderToStaticMarkup(<ReminderList reminders={list} onSelect={noop} onAdd={noop} onRemove={noop} initiallyShowDone />);
    expect(open).toMatch(/line-through[^>]*>velho</);
    expect(open).toContain('maxLength="40"');
  });

  it('lembrete aberto: texto inteiro editável, Concluir, Ver no Quadro e quem criou', () => {
    const item = reminder('r1', { title: 'Deploy', text: '- [ ] banco\n- [x] build', origin: { kind: 'claude', tabName: 'Aba 2' } });
    const html = renderToStaticMarkup(<ReminderDetail workspaceId="w" reminder={item} onBack={noop} onSave={noop} onRemove={noop} onShowOnBoard={noop} />);
    expect(html).toContain('- [ ] banco\n- [x] build</textarea>');
    expect(html).toContain('maxLength="2000"');
    expect(html).toContain('>Concluir<');
    expect(html).toContain('>Ver no Quadro<');
    expect(html).toContain('Criado pelo Claude da aba Aba 2');
    const done = renderToStaticMarkup(<ReminderDetail workspaceId="w" reminder={{ ...item, done: true }} onBack={noop} onSave={noop} onRemove={noop} onShowOnBoard={undefined} />);
    expect(done).toContain('>Reabrir<');
    expect(done).not.toContain('Ver no Quadro');
  });
});
