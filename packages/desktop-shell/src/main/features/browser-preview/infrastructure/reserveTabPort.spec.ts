import { describe, expect, it } from 'vitest';
import { type LazyCdpProxy } from './LazyCdpProxy';
import { listenOnAllowedPort } from './reserveTabPort';

const denied = (code: string) => Promise.reject(Object.assign(new Error(code), { code }));

/** Sistema que nega um bloco de portas, como o Windows com Hyper-V ou WinNAT. */
function systemDenying(isDenied: (port: number) => boolean) {
  const tried: number[] = [];
  const proxyFor = (port: number) => ({ port, listen: () => (tried.push(port), isDenied(port) ? denied('EACCES') : Promise.resolve()) }) as unknown as LazyCdpProxy;
  return { proxyFor, tried };
}

describe('porta do navegador que o sistema nega', () => {
  it('pula o bloco reservado inteiro e as portas de outras abas, e a aba fica com a que abriu', async () => {
    const { proxyFor, tried } = systemDenying((port) => port >= 39300 && port < 39500);
    const entry = { port: 39320, proxy: null as LazyCdpProxy | null };
    await listenOnAllowedPort(entry, proxyFor, async () => [39500, 39502]);
    expect([entry.port, entry.proxy?.port, tried.length]).toEqual([39501, 39501, 181]);
  });

  it('porta livre: uma tentativa, sem perguntar pelas outras abas', async () => {
    const { proxyFor, tried } = systemDenying(() => false);
    const entry = { port: 39320, proxy: null as LazyCdpProxy | null };
    await listenOnAllowedPort(entry, proxyFor, () => Promise.reject(new Error('não devia perguntar')));
    expect([entry.port, tried]).toEqual([39320, [39320]]);
  });

  it('ocupada por outro programa segue como erro, sem trocar de porta', async () => {
    const entry = { port: 39320, proxy: null as LazyCdpProxy | null };
    const proxyFor = (port: number) => ({ port, listen: () => denied('EADDRINUSE') }) as unknown as LazyCdpProxy;
    await expect(listenOnAllowedPort(entry, proxyFor, async () => [])).rejects.toThrow('EADDRINUSE');
    expect(entry).toEqual({ port: 39320, proxy: null });
  });

  it('sistema que nega tudo: desiste com um aviso claro', async () => {
    const { proxyFor, tried } = systemDenying(() => true);
    const entry = { port: 39320, proxy: null as LazyCdpProxy | null };
    await expect(listenOnAllowedPort(entry, proxyFor, async () => [])).rejects.toThrow('O sistema negou as portas');
    expect(entry.proxy).toBeNull();
    expect(tried.length).toBeLessThanOrEqual(1001);
  });
});
