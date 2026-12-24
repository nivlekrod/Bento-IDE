import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Tag } from 'lucide-react';
import { type WorkspaceReminder } from '@bento/core-domain';
import { useAnchoredPopover } from './anchoredPopover';
import { HIT_AREA_ICON } from './hitArea';
import { ReminderDetail } from './ReminderDetail';
import { ReminderList } from './ReminderList';
import { useCloseOnOutside } from './useCloseOnOutside';
import { useReminders } from './useWorkspaceReminders';

export interface WorkspaceRemindersProps {
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly reminders: ReadonlyArray<WorkspaceReminder> | undefined;
  /** Abre o Quadro do workspace no cartão do lembrete; ausente = sem "Ver no Quadro". */
  readonly onShowOnBoard?: ((reminderId: string) => void) | undefined;
  /** Na IDE, o menu aberto esconde a view do Theia, que fica por cima de tudo. */
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
}

/** Largo para ler título e texto; `popoverBox` encolhe se a janela for menor. */
const MENU_WIDTH = 440;
/** Acima de tudo (cartões, barras) e com rolagem própria: nunca sai da janela. */
const MENU = 'z-[1000] overflow-y-auto rounded-md border border-white/[0.14] bg-[#181a1f] p-1.5 text-[12px] shadow-2xl';

const ICON = `${HIT_AREA_ICON} inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-zinc-400 hover:bg-white/[0.09] hover:text-zinc-100`;

/**
 * Lembretes do workspace (R79): ícone com bolinha quando há algum aberto; no menu, os abertos, os
 * concluídos recolhidos e um campo para criar. Clicar num lembrete abre o texto inteiro para editar.
 */
export function WorkspaceReminders({ workspaceId, workspaceName, reminders: initial, onShowOnBoard, onOpenChange }: WorkspaceRemindersProps) {
  const state = useReminders(workspaceId, initial ?? []);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const ref = useCloseOnOutside(open, () => setOpen(false), menuRef);
  const style = useAnchoredPopover(ref.current, open, MENU_WIDTH);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current !== open) {
      wasOpen.current = open;
      onOpenChange?.(open);
    }
  }, [open, onOpenChange]);
  const pending = state.reminders.filter((reminder) => !reminder.done);
  const current = state.reminders.find((reminder) => reminder.id === selected) ?? null;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={`Lembretes de ${workspaceName}`}
        title={pending.length > 0 ? `Pendente: ${pending.map((reminder) => reminder.title).join(', ')}` : 'Lembretes'}
        data-testid={`reminders-${workspaceName}`}
        className={ICON}
      >
        <Tag size={12} strokeWidth={1.6} />
        {pending.length > 0 ? <span data-testid={`reminders-dot-${workspaceName}`} className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-violet-300" /> : null}
      </button>
      {open && style ? createPortal(
        <div ref={menuRef} style={style} data-testid={`reminders-menu-${workspaceName}`} className={MENU}>
          {current ? (
            <ReminderDetail
              key={current.id}
              workspaceId={workspaceId}
              reminder={current}
              onBack={() => setSelected(null)}
              onSave={(edit) => void state.update(current.id, edit)}
              onRemove={() => {
                setSelected(null);
                void state.remove(current.id);
              }}
              onShowOnBoard={onShowOnBoard ? () => { setOpen(false); onShowOnBoard(current.id); } : undefined}
            />
          ) : (
            <ReminderList reminders={state.reminders} onSelect={setSelected} onAdd={(title) => void state.add(title)} onRemove={(id) => void state.remove(id)} />
          )}
          {state.error ? <p role="alert" className="px-2 py-1 text-rose-300">{state.error}</p> : null}
        </div>,
        document.body
      ) : null}
    </div>
  );
}
