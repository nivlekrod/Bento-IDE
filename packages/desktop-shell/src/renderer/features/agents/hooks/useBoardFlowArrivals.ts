import { useEffect } from 'react';
import { markRemoved } from '@bento/core-domain';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { BinaryFileData, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { replaceById } from '../board/replaceById';
import { type ExcalidrawLib } from './useExcalidrawLib';

/**
 * Fluxo desenhado pelo Claude (`draw_flow_on_board`) com o quadro aberto: junta os elementos e as
 * imagens na cena em memória (o arquivo já foi gravado; a próxima gravação do quadro os mantém)
 * e rola até eles. Apagados (`erase_from_board`) saem da cena. Só o quadro do mesmo workspace.
 */
export function useBoardFlowArrivals(lib: ExcalidrawLib, api: ExcalidrawImperativeAPI | null, workspaceId: string): void {
  useEffect(() => {
    if (!api) {
      return undefined;
    }
    return window.bentoApi.agents.onFlowAdded((flow) => {
      if (flow.workspaceId !== workspaceId) {
        return;
      }
      const existing = api.getSceneElementsIncludingDeleted();
      if (flow.replace) {
        // Cartões dos lembretes: mesmo id substitui no lugar, fora do histórico (o Ctrl+Z não desfaz o lembrete).
        const arriving = lib.restoreElements(flow.elements as ExcalidrawElement[], null);
        const elements = markRemoved(replaceById(existing, arriving), flow.removedIds ?? [], Date.now());
        api.updateScene({ elements, captureUpdate: lib.CaptureUpdateAction.NEVER });
        return;
      }
      if (flow.removedIds?.length) {
        // No histórico: o Ctrl+Z da pessoa traz de volta o que o Claude apagou.
        api.updateScene({ elements: markRemoved(existing, flow.removedIds, Date.now()), captureUpdate: lib.CaptureUpdateAction.IMMEDIATELY });
        return;
      }
      const known = new Set(existing.map((element) => element.id));
      const arriving = lib.restoreElements(flow.elements as ExcalidrawElement[], null).filter((element) => !known.has(element.id));
      if (arriving.length === 0) {
        return;
      }
      api.addFiles(Object.values(flow.files) as BinaryFileData[]);
      api.updateScene({ elements: [...existing, ...arriving], captureUpdate: lib.CaptureUpdateAction.IMMEDIATELY });
      api.scrollToContent(arriving, { fitToContent: true, animate: true });
    });
  }, [lib, api, workspaceId]);
}
