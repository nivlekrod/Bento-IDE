/** Onde a pessoa estava ao pedir "Reiniciar agora": o app reabre no mesmo workspace, projeto e aba. */
export interface RestartPlace {
  readonly workspaceId: string;
  readonly projectId: string;
  readonly tabId: string;
}

/** Lugar guardado com a hora, para um reinício que não aconteceu não sequestrar a abertura seguinte. */
export interface SavedRestartPlace {
  readonly place: RestartPlace;
  readonly savedAt: number;
}

/** Arquivo do lugar da volta: gravado antes de reiniciar e lido uma vez só na abertura. */
export interface RestartPlaceRepository {
  save(saved: SavedRestartPlace | null): Promise<void>;
  /** Lê e apaga (uma vez só). */
  take(): Promise<SavedRestartPlace | null>;
}

/**
 * O app em si: versão que roda, versão já baixada e o reinício (encerra sem matar o tmux, instala a
 * baixada e abre de novo pelo arquivo novo).
 */
export interface AppRestartGateway {
  runningVersion(): string;
  pendingVersion(): string | null;
  /** Rejeita, com o motivo para a tela, se a versão baixada não pode ser instalada agora. */
  ensureInstallable(): Promise<void>;
  restart(): void;
  /** Quem troca a versão é a pessoa (Portable do Windows, ou instalador barrado pelo antivírus). */
  updatesByHand(): boolean;
  openDownloadPage(): void;
}
