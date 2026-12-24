import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { MAX_REMINDER_TEXT, MAX_REMINDER_TITLE, type WorkspaceReminder } from '@bento/core-domain';
import { type ReminderEdit } from '../../../shared/contracts/reminders-ipc';
import { ReminderBoardItems } from './ReminderBoardItems';

export interface ReminderDetailProps {
  readonly workspaceId: string;
  readonly reminder: WorkspaceReminder;
  readonly onBack: () => void;
  readonly onSave: (edit: ReminderEdit) => void;
  readonly onRemove: () => void;
  readonly onShowOnBoard: (() => void) | undefined;
}

const FIELD = 'w-full rounded border border-white/[0.08] bg-[#1b1d23] px-2 text-zinc-100 placeholder:text-zinc-500 focus:border-violet-300/50 focus:outline-none';
const ACTION = 'h-6 cursor-pointer rounded-md border border-white/[0.08] bg-white/[0.04] px-2 text-zinc-300 hover:bg-white/[0.09] hover:text-zinc-100 disabled:cursor-default disabled:opacity-50';

function originLabel(reminder: WorkspaceReminder): string {
  return reminder.origin.kind === 'claude' ? `Criado pelo Claude da aba ${reminder.origin.tabName}` : 'Criado por você';
}

/** Lembrete aberto: título e texto inteiros para editar, concluir, ver no Quadro e o que o Quadro diz dele. */
export function ReminderDetail({ workspaceId, reminder, onBack, onSave, onRemove, onShowOnBoard }: ReminderDetailProps) {
  const [title, setTitle] = useState(reminder.title);
  const [text, setText] = useState(reminder.text ?? '');
  const dirty = title !== reminder.title || text !== (reminder.text ?? '');
  return (
    <div data-testid={`reminder-detail-${reminder.id}`} className="flex flex-col gap-1 p-1">
      <div className="flex items-center gap-1">
        <button type="button" aria-label="Voltar aos lembretes" onClick={onBack} className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-zinc-400 hover:bg-white/[0.09] hover:text-zinc-100">
          <ArrowLeft size={12} strokeWidth={1.6} />
        </button>
        <input value={title} maxLength={MAX_REMINDER_TITLE} onChange={(event) => setTitle(event.target.value)} aria-label="Título do lembrete" className={`h-6 font-medium ${FIELD} ${reminder.done ? 'line-through' : ''}`} />
      </div>
      <textarea
        value={text}
        maxLength={MAX_REMINDER_TEXT}
        rows={8}
        onChange={(event) => setText(event.target.value)}
        placeholder={'Detalhes (opcional)\n- [ ] item a fazer\n- [x] item feito'}
        aria-label="Texto do lembrete"
        className={`resize-y py-1 ${FIELD}`}
      />
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <button type="button" disabled={!dirty || !title.trim()} onClick={() => onSave({ title, text })} className={ACTION}>Salvar</button>
        <button type="button" onClick={() => onSave({ done: !reminder.done })} className={ACTION}>{reminder.done ? 'Reabrir' : 'Concluir'}</button>
        {onShowOnBoard ? <button type="button" onClick={onShowOnBoard} className={ACTION}>Ver no Quadro</button> : null}
        <button type="button" onClick={onRemove} className={`${ACTION} ml-auto`}>Remover</button>
      </div>
      <p className="px-0.5 text-zinc-500">{originLabel(reminder)}</p>
      <ReminderBoardItems workspaceId={workspaceId} reminder={reminder.title} />
    </div>
  );
}
