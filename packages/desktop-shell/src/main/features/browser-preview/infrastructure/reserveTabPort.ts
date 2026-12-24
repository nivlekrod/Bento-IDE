import { nextFreeDebugPort } from '@bento/core-domain';
import { type LazyCdpProxy } from './LazyCdpProxy';

/** O Windows reserva blocos de 100 portas (Hyper-V, WinNAT, Docker), às vezes vários seguidos. */
const MAX_DENIED = 1000;

const isDenied = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'EACCES';

/**
 * Abre o proxy da aba. Porta que o sistema nega nunca vai abrir, então a aba fica com a próxima que
 * abrir, fora as de outras abas; porta ocupada por outro programa segue como erro.
 */
export async function listenOnAllowedPort(
  entry: { port: number; proxy: LazyCdpProxy | null },
  proxyFor: (port: number) => LazyCdpProxy,
  portsOfOtherTabs: () => Promise<ReadonlyArray<number>>
): Promise<void> {
  let taken: ReadonlyArray<number> | null = null;
  for (let attempt = 0; attempt <= MAX_DENIED; attempt += 1) {
    const proxy = proxyFor(entry.port);
    entry.proxy = proxy;
    try {
      return await proxy.listen();
    } catch (error: unknown) {
      entry.proxy = null;
      if (!isDenied(error)) {
        throw error;
      }
      taken ??= await portsOfOtherTabs();
      entry.port = nextFreeDebugPort(entry.port + 1, taken);
    }
  }
  throw new Error('O sistema negou as portas do navegador desta aba.');
}
