import { useEffect, useRef } from 'react';
import { type RestartPlaceDto } from '@bento/core-domain';

/** Na abertura, uma vez: volta ao workspace, projeto e aba de antes do "Reiniciar agora" (R75). */
export function useRestartPlace(onPlace: (place: RestartPlaceDto) => void): void {
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current) {
      return;
    }
    handled.current = true;
    void window.bentoApi.appUpdate
      .takeRestartPlace()
      .then((response) => {
        if (response.ok && response.data) {
          onPlace(response.data);
        }
      })
      .catch(() => undefined);
  }, [onPlace]);
}
