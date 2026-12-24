import { useCallback, useEffect, useState } from 'react';
import { type BoardDigest, type WorkspaceReminder } from '@bento/core-domain';
import { type ReminderEdit } from '../../../shared/contracts/reminders-ipc';
import { type IpcResponse } from '../../../shared/contracts/ipc-response';

type ListResponse = IpcResponse<ReadonlyArray<WorkspaceReminder>>;

/**
 * Lembretes do workspace (R79): a lista vem do registro (prop) e muda sozinha quando o MCP ou o
 * Quadro mexem nela; cada ação devolve a lista já como ficou no main.
 */
export function useReminders(workspaceId: string, initial: ReadonlyArray<WorkspaceReminder>) {
  const [reminders, setReminders] = useState<ReadonlyArray<WorkspaceReminder>>(initial);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(initial);
  useEffect(() => setReminders(JSON.parse(key) as WorkspaceReminder[]), [key]);
  useEffect(
    () => window.bentoApi.agents.reminders.onChanged((change) => change.workspaceId === workspaceId && setReminders(change.reminders)),
    [workspaceId]
  );
  const apply = useCallback(async (pending: Promise<ListResponse>) => {
    const response = await pending;
    setError(response.ok ? null : response.error.message);
    if (response.ok) {
      setReminders(response.data);
    }
  }, []);
  const api = () => window.bentoApi.agents.reminders;
  return {
    reminders,
    error,
    add: (title: string) => apply(api().add(workspaceId, { title })),
    update: (id: string, edit: ReminderEdit) => apply(api().update(workspaceId, id, edit)),
    remove: (id: string) => apply(api().remove(workspaceId, id))
  };
}

/** Itens do Quadro do workspace que contêm o texto (lido no main, só texto). */
export function useBoardDigest(workspaceId: string, reminder: string): { readonly digest: BoardDigest | null; readonly error: string | null } {
  const [digest, setDigest] = useState<BoardDigest | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void window.bentoApi.agents.boardDigest(workspaceId, reminder).then((response) => {
      if (!alive) {
        return;
      }
      if (response.ok) {
        setDigest(response.data);
      } else {
        setError(response.error.message);
      }
    });
    return () => {
      alive = false;
    };
  }, [workspaceId, reminder]);
  return { digest, error };
}
