/** Espera curta: um menu que abre logo depois do outro não faz a view piscar no meio. */
const RESTORE_DELAY_MS = 120;

export interface ViewRestoreTarget {
  readonly activeTabId: string | null;
  readonly modalOpen: boolean;
}

/**
 * Traz a view do Theia de volta depois que um menu fecha. `read` roda só na hora de voltar: o item
 * clicado pode ter aberto uma aba nova nesse meio-tempo. Devolve o cancelamento.
 */
export function restoreViewLater(read: () => ViewRestoreTarget, restore: (activeTabId: string | null) => void): () => void {
  const timer = setTimeout(() => {
    const { activeTabId, modalOpen } = read();
    if (!modalOpen) {
      restore(activeTabId);
    }
  }, RESTORE_DELAY_MS);
  return () => clearTimeout(timer);
}
