/** "Ver no Quadro" (R79): o pedido fica guardado até o quadro do workspace abrir (ou já aberto, ouve o aviso). */
export const BOARD_FOCUS_EVENT = 'bento:board-focus';
const pending = new Map<string, string>();

export function requestBoardFocus(workspaceId: string, elementId: string): void {
  pending.set(workspaceId, elementId);
  window.dispatchEvent(new CustomEvent<string>(BOARD_FOCUS_EVENT, { detail: workspaceId }));
}

/** Elemento a focar no quadro deste workspace (uma vez só). */
export function takeBoardFocus(workspaceId: string): string | null {
  const elementId = pending.get(workspaceId) ?? null;
  pending.delete(workspaceId);
  return elementId;
}
