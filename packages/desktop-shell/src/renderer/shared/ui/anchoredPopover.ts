import { type CSSProperties, useLayoutEffect, useState } from 'react';

const MARGIN = 8;
const GAP = 4;

export interface PopoverBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly maxHeight: number;
}

/**
 * Caixa do menu presa à janela: alinhada pela direita ao botão, nunca sai pelas bordas (fica com
 * `MARGIN` de folga) e desce até o fim da janela com rolagem. Função pura para o teste.
 */
export function popoverBox(anchor: Pick<DOMRect, 'right' | 'bottom'>, viewport: { readonly width: number; readonly height: number }, wanted: number): PopoverBox {
  const width = Math.max(200, Math.min(wanted, viewport.width - MARGIN * 2));
  const left = Math.min(Math.max(MARGIN, anchor.right - width), viewport.width - MARGIN - width);
  const top = Math.min(anchor.bottom + GAP, viewport.height - MARGIN - 120);
  return { left, top, width, maxHeight: Math.max(120, viewport.height - top - MARGIN) };
}

/** Estilo `fixed` do menu, recalculado ao abrir, ao redimensionar e ao rolar. */
export function useAnchoredPopover(anchor: HTMLElement | null, open: boolean, wanted: number): CSSProperties | null {
  const [style, setStyle] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open || !anchor) {
      setStyle(null);
      return undefined;
    }
    const place = () => {
      const box = popoverBox(anchor.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }, wanted);
      setStyle({ position: 'fixed', left: box.left, top: box.top, width: box.width, maxHeight: box.maxHeight });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor, open, wanted]);
  return style;
}
