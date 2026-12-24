import { useEffect } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { BOARD_FOCUS_EVENT, takeBoardFocus } from '../board/boardFocus';

/** Rola o quadro até o cartão pedido ("Ver no Quadro") e o deixa selecionado. */
export function useBoardFocus(api: ExcalidrawImperativeAPI | null, workspaceId: string): void {
  useEffect(() => {
    if (!api) {
      return undefined;
    }
    const focus = () => {
      const elementId = takeBoardFocus(workspaceId);
      const target = elementId ? api.getSceneElements().filter((element) => element.id === elementId) : [];
      if (elementId && target.length > 0) {
        api.updateScene({ appState: { selectedElementIds: { [elementId]: true } } });
        api.scrollToContent(target, { fitToContent: false, animate: true });
      }
    };
    focus();
    const onRequest = (event: Event) => (event as CustomEvent<string>).detail === workspaceId && focus();
    window.addEventListener(BOARD_FOCUS_EVENT, onRequest);
    return () => window.removeEventListener(BOARD_FOCUS_EVENT, onRequest);
  }, [api, workspaceId]);
}
