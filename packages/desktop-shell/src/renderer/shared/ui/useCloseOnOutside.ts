import { useEffect, useRef } from 'react';

/**
 * Fecha o menu com Esc ou com clique fora do elemento do `ref`. `extra` é o menu que foi para o
 * `body` (portal): clique nele não conta como fora.
 */
export function useCloseOnOutside(open: boolean, close: () => void, extra?: { readonly current: HTMLElement | null }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && close();
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (ref.current && !ref.current.contains(target) && !extra?.current?.contains(target)) {
        close();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [open, close, extra]);
  return ref;
}
