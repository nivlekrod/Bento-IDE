import { useBoardDigest } from './useWorkspaceReminders';

/**
 * Itens do Quadro do workspace que citam o título do lembrete (leitura só em texto, `read_board`);
 * o título do próprio cartão do lembrete não conta.
 */
export function ReminderBoardItems({ workspaceId, reminder }: { readonly workspaceId: string; readonly reminder: string }) {
  const { digest, error } = useBoardDigest(workspaceId, reminder);
  if (error) {
    return <p className="px-2 py-1 text-[11px] text-rose-300">{error}</p>;
  }
  if (!digest) {
    return <p className="px-2 py-1 text-[11px] text-zinc-500">Lendo o Quadro…</p>;
  }
  const items = digest.items.filter((item) => item !== reminder);
  if (items.length === 0) {
    return <p className="px-2 py-1 text-[11px] text-zinc-500">Nada mais no Quadro com “{reminder}”.</p>;
  }
  return (
    <ul data-testid={`reminder-items-${reminder}`} className="max-h-40 overflow-y-auto px-2 py-1">
      {items.map((item, index) => (
        <li key={`${index}-${item}`} className="py-0.5 text-[11px] text-zinc-300">
          {item}
        </li>
      ))}
    </ul>
  );
}
