import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type AgentsOverviewDto } from '@bento/core-domain';
import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI, ExcalidrawInitialDataState, PointerDownState } from '@excalidraw/excalidraw/types';
import '@excalidraw/excalidraw/index.css';
import { agentTargetOf, currentWorkspaceAgents, type OverlayShape, overlayShapes } from '../board/agentBoardScene';
import { withValidOrderKeys } from '../board/sceneOrderKeys';
import { useAgentBoardSync } from '../hooks/useAgentBoardSync';
import { useBoardFlowArrivals } from '../hooks/useBoardFlowArrivals';
import { useBoardFocus } from '../hooks/useBoardFocus';
import { type ExcalidrawLib } from '../hooks/useExcalidrawLib';
import { type AgentTarget } from '../types';
import { AgentBoardOverlay, type BoardViewport } from './AgentBoardOverlay';

export interface AgentBoardCanvasProps {
  readonly lib: ExcalidrawLib;
  readonly workspaceId: string;
  /** Cena salva deste workspace (null = quadro novo). */
  readonly scene: string | null;
  readonly overview: AgentsOverviewDto | null;
  readonly onSelect: (target: AgentTarget) => void;
  readonly onSceneChange: (serialize: () => string) => void;
}

function initialDataOf(scene: string | null): ExcalidrawInitialDataState {
  return scene ? (JSON.parse(withValidOrderKeys(scene)) as ExcalidrawInitialDataState) : {};
}

interface OverlayState {
  readonly signature: string;
  readonly shapes: ReadonlyArray<OverlayShape>;
  readonly viewport: BoardViewport;
}

const EMPTY_OVERLAY: OverlayState = { signature: '', shapes: [], viewport: { scrollX: 0, scrollY: 0, zoom: 1 } };

function overlayOf(elements: readonly OrderedExcalidrawElement[], appState: AppState): OverlayState {
  const shapes = overlayShapes(elements);
  const viewport = { scrollX: appState.scrollX, scrollY: appState.scrollY, zoom: appState.zoom.value };
  return { signature: JSON.stringify([shapes, viewport]), shapes, viewport };
}

/** Excalidraw livre do workspace; os agentes aparecem como os cartões da lista da Central (overlay). */
export function AgentBoardCanvas({ lib, workspaceId, scene, overview, onSelect, onSceneChange }: AgentBoardCanvasProps) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [ready, setReady] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [overlay, setOverlay] = useState<OverlayState>(EMPTY_OVERLAY);
  const lastVersion = useRef<string | null>(null);
  const initialData = useMemo(() => initialDataOf(scene), [scene]);
  const workspace = useMemo(() => currentWorkspaceAgents(overview, workspaceId), [overview, workspaceId]);
  useAgentBoardSync({ lib, api: ready ? api : null, workspace });
  useBoardFlowArrivals(lib, ready ? api : null, workspaceId);
  useBoardFocus(ready ? api : null, workspaceId);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 2000);
    return () => window.clearInterval(timer);
  }, []);

  // Grava só quando elementos ou imagens mudam (passar o mouse ou rolar não grava).
  const handleChange = useCallback(
    (elements: readonly OrderedExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
      if (appState.isLoading) {
        return;
      }
      setReady(true);
      // Passar o mouse também chama onChange: só redesenha o overlay se algo dele mudou.
      const next = overlayOf(elements, appState);
      setOverlay((current) => (current.signature === next.signature ? current : next));
      const version = `${lib.hashElementsVersion(elements)}:${Object.keys(files).length}`;
      const first = lastVersion.current === null;
      if (version !== lastVersion.current) {
        lastVersion.current = version;
        if (!first) {
          onSceneChange(() => lib.serializeAsJSON(elements, appState, files, 'local'));
        }
      }
    },
    [lib, onSceneChange]
  );

  // Clique (sem arrastar) num cartão abre a aba; arrastar só move.
  const handlePointerUp = useCallback(
    (activeTool: AppState['activeTool'], state: PointerDownState) => {
      const hit = state.hit.element;
      if (activeTool.type !== 'selection' || !hit || state.drag.hasOccurred || state.resize.isResizing) {
        return;
      }
      const target = agentTargetOf(hit, workspaceId);
      if (target) {
        onSelect(target);
      }
    },
    [onSelect, workspaceId]
  );

  const { Excalidraw } = lib;
  return (
    <div className="relative isolate h-full w-full" data-testid="agent-board">
      <Excalidraw
        excalidrawAPI={setApi}
        initialData={initialData}
        theme="dark"
        langCode="pt-BR"
        onChange={handleChange}
        onPointerUp={handlePointerUp}
      />
      <AgentBoardOverlay shapes={overlay.shapes} viewport={overlay.viewport} workspace={workspace} now={now} />
    </div>
  );
}
