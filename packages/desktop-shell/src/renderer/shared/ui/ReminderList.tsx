import { useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { MAX_REMINDER_TITLE, type WorkspaceReminder } from '@bento/core-domain';

export interface ReminderListProps {
  readonly reminders: ReadonlyArray<WorkspaceReminder>;
  readonly onSelect: (id: string) => void;
  readonly onAdd: (title: string) => void;
  readonly onRemove: (id: string) => void;
  /** Concluídos começam recolhidos; o teste abre direto. */
  readonly initiallyShowDone?: boolean;
}

function Row({ reminder, onSelect, onRemove }: { readonly reminder: WorkspaceReminder; readonly onSelect: (id: string) => void; readonly onRemove: (id: string) => void }) {
  const tone = reminder.done ? 'text-zinc-500 line-through' : 'text-zinc-100';
  return (
    <div className="flex items-start gap-1 rounded hover:bg-white/[0.05]">
      <button type="button" onClick={() => onSelect(reminder.id)} className="min-w-0 flex-1 cursor-pointer px-2 py-1.5 text-left">
        <span className={`block break-words font-medium ${tone}`}>{reminder.title}</span>
        {reminder.text ? <span className="mt-0.5 line-clamp-2 whitespace-pre-line break-words text-[11px] leading-snug text-zinc-500">{reminder.text}</span> : null}
      </button>
      <button type="button" aria-label={`Remover ${reminder.title}`} onClick={() => onRemove(reminder.id)} className="mt-1 cursor-pointer rounded p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-100">
        <X size={12} strokeWidth={1.6} />
      </button>
    </div>
  );
}

/** Abertos em cima, concluídos recolhidos embaixo e o campo para criar (Enter). */
export function ReminderList({ reminders, onSelect, onAdd, onRemove, initiallyShowDone = false }: ReminderListProps) {
  const [draft, setDraft] = useState('');
  const [showDone, setShowDone] = useState(initiallyShowDone);
  const pending = reminders.filter((reminder) => !reminder.done);
  const done = reminders.filter((reminder) => reminder.done);
  const add = () => {
    if (draft.trim()) {
      onAdd(draft);
      setDraft('');
    }
  };
  return (
    <div data-testid="reminder-list">
      {pending.map((reminder) => <Row key={reminder.id} reminder={reminder} onSelect={onSelect} onRemove={onRemove} />)}
      {done.length > 0 ? (
        <button type="button" onClick={() => setShowDone((value) => !value)} className="flex w-full cursor-pointer items-center gap-1 px-2 py-1 text-left text-zinc-500 hover:text-zinc-300">
          <ChevronRight size={11} strokeWidth={1.6} className={showDone ? 'rotate-90' : ''} />
          Concluídos ({done.length})
        </button>
      ) : null}
      {showDone ? done.map((reminder) => <Row key={reminder.id} reminder={reminder} onSelect={onSelect} onRemove={onRemove} />) : null}
      <input
        value={draft}
        maxLength={MAX_REMINDER_TITLE}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => event.key === 'Enter' && add()}
        placeholder="Novo lembrete"
        aria-label="Novo lembrete"
        className="mt-1.5 h-7 w-full rounded border border-white/[0.08] bg-[#1b1d23] px-2 text-zinc-100 placeholder:text-zinc-500 focus:border-violet-300/50 focus:outline-none"
      />
    </div>
  );
}
