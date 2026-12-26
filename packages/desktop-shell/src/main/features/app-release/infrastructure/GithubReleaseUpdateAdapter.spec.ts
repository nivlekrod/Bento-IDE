import { describe, expect, it, vi } from 'vitest';
import { GithubReleaseUpdateAdapter, type ReleaseUpdater } from './GithubReleaseUpdateAdapter';

function setup(active: boolean, check: () => Promise<unknown> = async () => null, installerReopens = false, installerOpens?: (file: string) => Promise<void>) {
  const updater: ReleaseUpdater = {
    isUpdaterActive: () => active,
    checkForUpdates: vi.fn(check),
    install: vi.fn(() => true)
  };
  let downloaded: ((version: string, file: string) => void) | null = null;
  const announce = vi.fn();
  const logError = vi.fn();
  const adapter = new GithubReleaseUpdateAdapter({
    updater,
    onDownloaded: (listener) => {
      downloaded = listener;
    },
    announce,
    logError,
    installerReopens,
    installerOpens
  });
  return { adapter, updater, announce, logError, emitDownloaded: (version: string) => downloaded?.(version, `C:\\baixados\\${version}.exe`) };
}

describe('GithubReleaseUpdateAdapter', () => {
  it('fora do AppImage não procura nem instala nada', () => {
    const { adapter, updater } = setup(false);
    adapter.start();
    adapter.installPending();
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    expect(updater.install).not.toHaveBeenCalled();
  });

  it('sem versão baixada, fechar não instala', () => {
    const { adapter, updater } = setup(true);
    adapter.start();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    adapter.installPending();
    expect(updater.install).not.toHaveBeenCalled();
  });

  it('versão baixada: avisa a janela, fica pendente, e fechar instala uma vez só', () => {
    const { adapter, updater, announce, emitDownloaded } = setup(true);
    adapter.start();
    expect(adapter.pendingVersion()).toBeNull();
    emitDownloaded('0.2.0');
    expect(announce).toHaveBeenCalledWith('0.2.0');
    expect(adapter.pendingVersion()).toBe('0.2.0');
    adapter.installPending();
    expect(adapter.pendingVersion()).toBeNull();
    adapter.installPending();
    expect(updater.install).toHaveBeenCalledTimes(1);
    expect(updater.install).toHaveBeenCalledWith(true, false);
  });

  it('no Windows quem reabre é o instalador, e só no "Reiniciar agora": ao fechar, a versão nova espera a próxima abertura', () => {
    const restarted = setup(true, undefined, true);
    restarted.adapter.start();
    expect(restarted.adapter.installPending({ reopen: true })).toBe(false);
    restarted.emitDownloaded('0.2.0');
    expect(restarted.adapter.installPending({ reopen: true })).toBe(true);
    expect(restarted.updater.install).toHaveBeenCalledWith(true, true);
    const closed = setup(true, undefined, true);
    closed.adapter.start();
    closed.emitDownloaded('0.2.0');
    expect(closed.adapter.installPending()).toBe(false);
    expect(closed.updater.install).toHaveBeenCalledWith(true, false);
    const linux = setup(true);
    linux.adapter.start();
    linux.emitDownloaded('0.2.0');
    expect(linux.adapter.installPending({ reopen: true })).toBe(false);
    expect(linux.updater.install).toHaveBeenCalledWith(true, false);
  });

  it('com instalador (Windows), a versão só é oferecida depois de ele abrir; fechar antes disso não instala', async () => {
    let opened = (): void => undefined;
    const installerOpens = vi.fn(() => new Promise<void>((resolve) => (opened = resolve)));
    const { adapter, updater, announce, emitDownloaded } = setup(true, undefined, true, installerOpens);
    adapter.start();
    emitDownloaded('0.2.0');
    expect(installerOpens).toHaveBeenCalledWith('C:\\baixados\\0.2.0.exe');
    expect(adapter.pendingVersion()).toBeNull();
    adapter.installPending();
    expect(updater.install).not.toHaveBeenCalled();
    opened();
    await vi.waitFor(() => expect(announce).toHaveBeenCalledWith('0.2.0'));
    expect(adapter.pendingVersion()).toBe('0.2.0');
    adapter.installPending();
    expect(updater.install).toHaveBeenCalledTimes(1);
  });

  it('instalador barrado: avisa que a troca é da pessoa, não insiste e fechar não instala; a versão seguinte volta ao normal', async () => {
    const installerOpens = vi.fn(async () => undefined as void).mockRejectedValueOnce(new Error('barrado'));
    const { adapter, updater, announce, logError, emitDownloaded } = setup(true, undefined, true, installerOpens);
    adapter.start();
    emitDownloaded('0.2.0');
    await vi.waitFor(() => expect(announce).toHaveBeenCalledWith('0.2.0'));
    expect(logError).toHaveBeenCalledWith('barrado');
    expect([adapter.pendingVersion(), adapter.needsHand()]).toEqual(['0.2.0', true]);
    emitDownloaded('0.2.0');
    expect(installerOpens).toHaveBeenCalledTimes(1);
    expect(adapter.installPending({ reopen: true })).toBe(false);
    expect(updater.install).not.toHaveBeenCalled();
    emitDownloaded('0.2.1');
    await vi.waitFor(() => expect(adapter.pendingVersion()).toBe('0.2.1'));
    expect(adapter.needsHand()).toBe(false);
    adapter.installPending();
    expect(updater.install).toHaveBeenCalledTimes(1);
  });

  it('antes de reiniciar, confere de novo o mesmo arquivo; barrado agora, o próximo clique já é a página de download', async () => {
    const installerOpens = vi.fn(async () => undefined as void);
    const { adapter, announce, emitDownloaded } = setup(true, undefined, true, installerOpens);
    adapter.start();
    emitDownloaded('0.2.0');
    await vi.waitFor(() => expect(adapter.pendingVersion()).toBe('0.2.0'));
    await expect(adapter.ensureInstallable()).resolves.toBeUndefined();
    expect(adapter.needsHand()).toBe(false);
    installerOpens.mockRejectedValueOnce(new Error('barrado'));
    await expect(adapter.ensureInstallable()).rejects.toThrow('barrado');
    expect(installerOpens).toHaveBeenLastCalledWith('C:\\baixados\\0.2.0.exe');
    expect(adapter.needsHand()).toBe(true);
    expect(announce).toHaveBeenCalledTimes(2);
    await expect(setup(true).adapter.ensureInstallable()).resolves.toBeUndefined();
    adapter.installPending();
  });

  it('falha de rede vai para o log, sem derrubar o app', async () => {
    const { adapter, logError } = setup(true, async () => {
      throw new Error('sem rede');
    });
    adapter.start();
    await vi.waitFor(() => expect(logError).toHaveBeenCalledWith('sem rede'));
    adapter.installPending();
  });

  it('release rápida procura a cada volta; desligada, só depois de 6 h', async () => {
    vi.useFakeTimers();
    try {
      let hot = true;
      let clock = 0;
      const updater: ReleaseUpdater = { isUpdaterActive: () => true, checkForUpdates: vi.fn(async () => null), install: vi.fn(() => true) };
      const adapter = new GithubReleaseUpdateAdapter({ updater, onDownloaded: () => undefined, announce: vi.fn(), logError: vi.fn(), hotRelease: async () => hot, now: () => clock, intervalMs: 1000 });
      adapter.start();
      expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
      hot = false;
      clock = 60_000;
      await vi.advanceTimersByTimeAsync(1000);
      expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
      clock = 7 * 60 * 60 * 1000;
      await vi.advanceTimersByTimeAsync(1000);
      expect(updater.checkForUpdates).toHaveBeenCalledTimes(3);
      adapter.installPending();
    } finally {
      vi.useRealTimers();
    }
  });
});
