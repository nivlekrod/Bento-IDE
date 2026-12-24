import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import { isAbsolutePath } from '@bento/core-domain';
import { CHANGED_FILES_IPC_CHANNELS, type ChangedFileDto } from '../../../../shared/contracts/changed-files-ipc';
import { type IpcResponse } from '../../../../shared/contracts/workspaces-ipc';

const pathSchema = z.string().min(2).max(4096).refine(isAbsolutePath);

export interface ChangedFileBaseIpcControllerDeps {
  readonly tabIdForWebContents: (webContentsId: number) => string | null;
  /** Só arquivos da última lista "Modificados" mandada para a aba do remetente. */
  readonly sentFile: (tabId: string, path: string) => ChangedFileDto | null;
  readonly readBase: (file: ChangedFileDto) => Promise<string | null>;
}

function parsePath(payload: unknown): string | null {
  try {
    return pathSchema.parse(payload);
  } catch {
    return null;
  }
}

/** Valida o pedido da view: a aba vem do remetente e o caminho precisa estar na lista dela. */
export async function baseContentFor(deps: ChangedFileBaseIpcControllerDeps, senderId: number, payload: unknown): Promise<IpcResponse<string | null>> {
  const tabId = deps.tabIdForWebContents(senderId);
  const file = tabId ? deps.sentFile(tabId, parsePath(payload) ?? '') : null;
  if (!file) {
    return { ok: true, data: null };
  }
  return { ok: true, data: await deps.readBase(file) };
}

/** Conteúdo no último commit de um arquivo da lista "Modificados", para o editor pintar verde e vermelho. */
export class ChangedFileBaseIpcController {
  public constructor(private readonly deps: ChangedFileBaseIpcControllerDeps) {}

  public register(): void {
    ipcMain.handle(CHANGED_FILES_IPC_CHANNELS.BASE_CONTENT, (event: IpcMainInvokeEvent, payload: unknown) =>
      baseContentFor(this.deps, event.sender.id, payload).catch(() => ({ ok: true, data: null }) as const)
    );
  }
}
