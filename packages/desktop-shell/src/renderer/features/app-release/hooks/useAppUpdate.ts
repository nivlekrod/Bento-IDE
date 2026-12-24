import { useCallback, useEffect, useRef, useState } from 'react';
import { type AppUpdateStatusDto } from '@bento/core-domain';
import { versionToAnnounce } from '../model/appUpdateView';

export interface AppUpdateState {
  readonly status: AppUpdateStatusDto | null;
  /** Versão nova baixada (null = em dia; o ↺ do Claude segue o aviso dele). */
  readonly pending: string | null;
  /** Portable: o clique abre a página de download em vez de reiniciar. */
  readonly byHand: boolean;
  readonly restarting: boolean;
  readonly error: string | null;
  readonly restartNow: () => void;
}

/** Versão do Bento (lida ao montar e avisada pelo main quando a nova termina de baixar). */
export function useAppVersionStatus(): AppUpdateStatusDto | null {
  const [status, setStatus] = useState<AppUpdateStatusDto | null>(null);
  useEffect(() => {
    let cancelled = false;
    void window.bentoApi.appUpdate
      .status()
      .then((response) => !cancelled && response.ok && setStatus(response.data))
      .catch(() => undefined);
    const stop = window.bentoApi.appUpdate.onReady((next) => setStatus(next));
    return () => {
      cancelled = true;
      stop();
    };
  }, []);
  return status;
}

/** " · Bento vX.Y.Z" para cabeçalhos (vazio até ler a versão). */
export function useAppVersionLabel(): string {
  const running = useAppVersionStatus()?.running;
  return running ? ` · Bento v${running}` : '';
}

/** Versão nova no ↺ do Claude (R75): `tabId` é onde o app reabre depois de reiniciar. */
export function useAppUpdate(tabId: string | null): AppUpdateState {
  const status = useAppVersionStatus();
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const pending = versionToAnnounce(status);
  const byHand = status?.byHand === true;

  const restartNow = useCallback(() => {
    // Segundo clique enquanto reinicia não pede outro reinício.
    if (busy.current) {
      return;
    }
    busy.current = true;
    setRestarting(true);
    setError(null);
    void window.bentoApi.appUpdate
      .restart(tabId)
      .then((response) => (response.ok ? undefined : response.error.message))
      .catch((failure: unknown) => (failure instanceof Error ? failure.message : 'Falha ao reiniciar o Bento.'))
      .then((message) => {
        // Deu certo: o app já está fechando (o Portable segue aberto). Só a falha volta para a tela.
        if (message || byHand) {
          busy.current = false;
          setError(message ?? null);
          setRestarting(false);
        }
      });
  }, [tabId, byHand]);

  return { status, pending, byHand, restarting, error, restartNow };
}
