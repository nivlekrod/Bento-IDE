import { type WorkspaceReminder } from '@bento/core-domain';
import { type IpcResponse } from './ipc-response';

/** Lembretes do workspace (R79): a janela manda só o workspace e o id; regras e Quadro ficam no main. */
export const REMINDERS_IPC_CHANNELS = {
  LIST: 'bento:reminders:list',
  ADD: 'bento:reminders:add',
  UPDATE: 'bento:reminders:update',
  REMOVE: 'bento:reminders:remove',
  /** main → janela: a lista mudou (MCP, Quadro ou outra tela). */
  CHANGED: 'bento:reminders:changed'
} as const;

export interface RemindersChangedDto {
  readonly workspaceId: string;
  readonly reminders: ReadonlyArray<WorkspaceReminder>;
}

export interface ReminderEdit {
  readonly title?: string;
  readonly text?: string;
  readonly done?: boolean;
}

export interface RemindersBridgeApi {
  list(workspaceId: string): Promise<IpcResponse<ReadonlyArray<WorkspaceReminder>>>;
  add(workspaceId: string, input: { readonly title: string; readonly text?: string }): Promise<IpcResponse<ReadonlyArray<WorkspaceReminder>>>;
  update(workspaceId: string, id: string, edit: ReminderEdit): Promise<IpcResponse<ReadonlyArray<WorkspaceReminder>>>;
  remove(workspaceId: string, id: string): Promise<IpcResponse<ReadonlyArray<WorkspaceReminder>>>;
  onChanged(listener: (change: RemindersChangedDto) => void): () => void;
}
