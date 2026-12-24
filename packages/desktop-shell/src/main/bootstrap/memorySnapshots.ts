import os from 'node:os';
import { type BentoDiagnosticsLogger } from '../features/diagnostics';
import { type SessionSnapshots, type SessionTerminals } from '../features/task-tabs';

const SNAPSHOT_INTERVAL_MS = 15 * 60 * 1000;
/** Abas e segredos atualizados para a foto síncrona do fechamento (aba nova também entra). */
const TABS_REFRESH_MS = 60 * 1000;

/**
 * Foto da memória no log de diagnóstico (ao abrir e a cada 15 min): memória disponível e quantas
 * sessões tmux e terminais de comando o Bento mantém. Só números (R18).
 */
export function startMemorySnapshots(
  logger: BentoDiagnosticsLogger,
  terminals: Pick<SessionTerminals, 'listSessions'>,
  screens: Pick<SessionSnapshots, 'capture' | 'refresh'>
): () => void {
  const stopScreens = startScreenSnapshots(screens);
  const snapshot = async (): Promise<void> => {
    const sessions = (await terminals.listSessions()).filter((name) => name.startsWith('bento_'));
    const commandTerminals = sessions.filter((name) => /_cmd\d+$/.test(name)).length;
    const availableMb = Math.round(os.freemem() / 1024 ** 2);
    logger.info({
      scope: 'memory',
      event: 'memory.snapshot',
      message: `Memória disponível: ${availableMb} MB · ${sessions.length} sessões tmux (${commandTerminals} terminais de comando)`,
      details: { availableMb, tmuxSessions: sessions.length, commandTerminals }
    });
  };
  const first = setTimeout(() => void snapshot().catch(() => undefined), 60_000);
  const timer = setInterval(() => void snapshot().catch(() => undefined), SNAPSHOT_INTERVAL_MS);
  first.unref();
  timer.unref();
  return () => {
    stopScreens();
    clearTimeout(first);
    clearInterval(timer);
  };
}

/** Foto da tela dos terminais a cada 15 min, junto da foto da memória (R65); ao fechar, `captureSync`. */
function startScreenSnapshots(screens: Pick<SessionSnapshots, 'capture' | 'refresh'>): () => void {
  const capture = setInterval(() => void screens.capture().catch(() => undefined), SNAPSHOT_INTERVAL_MS);
  const refresh = setInterval(() => void screens.refresh().catch(() => undefined), TABS_REFRESH_MS);
  capture.unref();
  refresh.unref();
  return () => {
    clearInterval(capture);
    clearInterval(refresh);
  };
}
