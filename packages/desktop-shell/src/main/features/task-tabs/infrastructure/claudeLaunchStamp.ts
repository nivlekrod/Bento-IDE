import { type ClaudeLaunchStamp } from './JsonFileClaudeLaunchRepository';

/** Marcas de abertura do Claude de cada aba e a marca deste Bento. */
export interface ClaudeLaunchStamps {
  readonly current: ClaudeLaunchStamp;
  read(tabId: string): Promise<ClaudeLaunchStamp | null>;
  write(tabId: string, stamp: ClaudeLaunchStamp): Promise<void>;
}

/** Claude aberto antes de o Bento gravar a marca: veio de uma versão anterior. */
export const UNKNOWN_LAUNCH_VERSION = 'anterior';

/**
 * Claude que nasce agora ganha a marca deste Bento. O que já estava vivo (sobreviveu ao reinício do
 * Bento) e abriu com outro catálogo de ferramentas devolve a versão com que abriu; em dia, null.
 * Falha ao ler ou gravar nunca vira aviso.
 */
export async function trackClaudeLaunch(stamps: ClaudeLaunchStamps | undefined, tabId: string, born: boolean): Promise<string | null> {
  if (!stamps) {
    return null;
  }
  if (born) {
    await stamps.write(tabId, stamps.current).catch(() => undefined);
    return null;
  }
  const stamp = await stamps.read(tabId).catch(() => undefined);
  if (stamp === undefined) {
    return null;
  }
  return stamp === null ? UNKNOWN_LAUNCH_VERSION : launchVersionIfStale(stamp, stamps.current);
}

/** Só o catálogo de ferramentas conta: versão nova sem ferramenta nova não pede para reabrir. */
export function launchVersionIfStale(stamp: ClaudeLaunchStamp, current: ClaudeLaunchStamp): string | null {
  return stamp.tools === current.tools ? null : stamp.appVersion;
}
