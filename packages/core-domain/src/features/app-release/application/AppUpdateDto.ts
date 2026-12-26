import { type RestartPlace } from '../domain/AppReleasePorts';

export interface AppUpdateStatusDto {
  /** Versão que está rodando (`app.getVersion()`). */
  readonly running: string;
  /** Versão nova já baixada, que entra ao reiniciar; null = em dia. */
  readonly pending: string | null;
  /** Este Bento não se troca sozinho (Portable, ou instalador barrado): o caminho é a página de download. */
  readonly byHand: boolean;
}

export type RestartPlaceDto = RestartPlace;
