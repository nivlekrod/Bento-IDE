/** Onde fica o quadro (cena do Excalidraw) da Central de Agentes de cada workspace. */
export interface AgentBoardRepository {
  /** Cena serializada do workspace, ou null se ele ainda não tem quadro. */
  load(workspaceId: string): Promise<string | null>;
  save(workspaceId: string, scene: string): Promise<void>;
}

/** Avisa a janela que um fluxo entrou no quadro do workspace (o quadro aberto junta sem recarregar). */
export interface BoardFlowNotifier {
  flowAdded(workspaceId: string, patch: { readonly elements: ReadonlyArray<unknown>; readonly files: Readonly<Record<string, unknown>>; readonly removedIds?: ReadonlyArray<string>; readonly replace?: boolean }): void;
}
