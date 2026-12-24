import { type RestartPlace } from '../domain/AppReleasePorts';

export interface AppUpdateStatusDto {
  /** Versão que está rodando (`app.getVersion()`). */
  readonly running: string;
  /** Versão nova já baixada, que entra ao reiniciar; null = em dia. */
  readonly pending: string | null;
  /** Este Bento não se troca sozinho (Portable): `pending` só existe na página de download. */
  readonly byHand: boolean;
}

export type RestartPlaceDto = RestartPlace;
