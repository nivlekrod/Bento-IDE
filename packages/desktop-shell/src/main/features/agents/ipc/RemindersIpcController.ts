import { ipcMain } from 'electron';
import { z } from 'zod';
import { type ManageWorkspaceRemindersUseCase, MAX_REMINDER_TEXT, MAX_REMINDER_TITLE, REMINDER_ID } from '@bento/core-domain';
import { respond } from '../../../shared/ipcRespond';
import { REMINDERS_IPC_CHANNELS } from '../../../../shared/contracts/reminders-ipc';

// Só o workspace e o id vêm da janela; o texto é cortado e limpo de novo no domínio.
const workspaceId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const id = z.string().regex(REMINDER_ID);
const title = z.string().max(MAX_REMINDER_TITLE * 4);
const text = z.string().max(MAX_REMINDER_TEXT * 2);
const listSchema = z.object({ workspaceId }).strict();
const addSchema = z.object({ workspaceId, title, text: text.optional() }).strict();
const updateSchema = z.object({ workspaceId, id, title: title.optional(), text: text.optional(), done: z.boolean().optional() }).strict();
const removeSchema = z.object({ workspaceId, id }).strict();

/** Lembretes do ícone (R79): cada mudança devolve a lista do workspace já como ficou. */
export class RemindersIpcController {
  public constructor(private readonly reminders: ManageWorkspaceRemindersUseCase) {}

  public register(): void {
    ipcMain.handle(REMINDERS_IPC_CHANNELS.LIST, (_event, payload: unknown) =>
      respond(() => this.reminders.list(listSchema.parse(payload)), 'Erro ao ler os lembretes.')
    );
    ipcMain.handle(REMINDERS_IPC_CHANNELS.ADD, (_event, payload: unknown) =>
      respond(async () => {
        const input = addSchema.parse(payload);
        await this.reminders.add({ workspaceId: input.workspaceId }, { title: input.title, text: input.text });
        return this.reminders.list({ workspaceId: input.workspaceId });
      }, 'Erro ao criar o lembrete.')
    );
    ipcMain.handle(REMINDERS_IPC_CHANNELS.UPDATE, (_event, payload: unknown) =>
      respond(async () => {
        const { workspaceId: scope, id: reminderId, ...patch } = updateSchema.parse(payload);
        await this.reminders.update({ workspaceId: scope }, reminderId, patch);
        return this.reminders.list({ workspaceId: scope });
      }, 'Erro ao salvar o lembrete.')
    );
    ipcMain.handle(REMINDERS_IPC_CHANNELS.REMOVE, (_event, payload: unknown) =>
      respond(async () => {
        const input = removeSchema.parse(payload);
        await this.reminders.remove({ workspaceId: input.workspaceId }, input.id);
        return this.reminders.list({ workspaceId: input.workspaceId });
      }, 'Erro ao remover o lembrete.')
    );
  }
}
