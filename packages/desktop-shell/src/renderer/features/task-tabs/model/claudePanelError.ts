/** Resposta do main a um pedido de mostrar (`visible`) ou esconder o terminal do Claude. */
export interface ClaudePanelAnswer {
  readonly visible: boolean;
  readonly failure: string | null;
}

/** A falha ao abrir fecha o painel, e o pedido de fechar dá certo: esse sucesso não apaga o motivo. */
export function claudePanelErrorAfter(previous: string | null, { visible, failure }: ClaudePanelAnswer): string | null {
  return failure ?? (visible ? null : previous);
}
