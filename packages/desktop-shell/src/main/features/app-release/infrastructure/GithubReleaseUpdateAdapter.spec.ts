import { describe, expect, it, vi } from 'vitest';
import { GithubReleaseUpdateAdapter, type ReleaseUpdater } from './GithubReleaseUpdateAdapter';

function setup(active: boolean, check: () => Promise<unknown> = async () => null, installerReopens = false) {
  const updater: ReleaseUpdater = {
    isUpdaterActive: () => active,
    checkForUpdates: vi.fn(check),
    install: vi.fn(() => true)
  };
  let downloaded: ((version: string) => void) | null = null;
  const announce = vi.fn();
  const logError = vi.fn();
  const adapter = new GithubReleaseUpdateAdapter({
    updater,
    onDownloaded: (listener) => {
      downloaded = listener;
    },
    announce,
    logError,
    installerReopens
  });
  return { adapter, updater, announce, logError, emitDownloaded: (version: string) => downloaded?.(version) };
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
