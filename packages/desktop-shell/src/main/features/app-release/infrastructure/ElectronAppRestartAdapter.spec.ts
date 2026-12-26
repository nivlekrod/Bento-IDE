import { describe, expect, it, vi } from 'vitest';
import { ElectronAppRestartAdapter, relaunchOptions } from './ElectronAppRestartAdapter';

function setup(env: NodeJS.ProcessEnv, installedPath: string | null = null, options: { readonly installerReopens?: boolean; readonly byHand?: boolean } = {}) {
  const calls: string[] = [];
  const relaunch = vi.fn(() => calls.push('relaunch'));
  const adapter = new ElectronAppRestartAdapter({
    runningVersion: () => '0.1.44',
    pendingVersion: () => '0.1.45',
    ensureInstallable: async () => undefined,
    installPending: () => {
      calls.push('install');
      return options.installerReopens === true;
    },
    shutdown: () => calls.push('shutdown'),
    relaunch,
    exit: (code) => calls.push(`exit ${code}`),
    env,
    argv: ['/tmp/.mount_bento/bento', '--no-sandbox'],
    installedPath: () => installedPath,
    updatesByHand: () => options.byHand === true,
    openDownloadPage: () => void calls.push('página')
  });
  return { adapter, calls, relaunch };
}

describe('Reiniciar agora (sem abrir janela nem reiniciar de verdade)', () => {
  it('encerra sem matar o tmux, instala, reabre e sai, nessa ordem', () => {
    const { adapter, calls } = setup({ APPIMAGE: '/home/h/Apps/Bento.AppImage' });
    expect(adapter.runningVersion()).toBe('0.1.44');
    expect(adapter.pendingVersion()).toBe('0.1.45');
    adapter.restart();
    expect(calls).toEqual(['shutdown', 'install', 'relaunch', 'exit 0']);
  });

  it('no AppImage reabre pelo arquivo (o novo, se o nome mudou), nunca pela montagem em /tmp', () => {
    const same = setup({ APPIMAGE: '/home/h/Apps/Bento.AppImage' });
    same.adapter.restart();
    expect(same.relaunch).toHaveBeenCalledWith({ execPath: '/home/h/Apps/Bento.AppImage', args: ['--no-sandbox'] });
    const renamed = setup({ APPIMAGE: '/home/h/Apps/Bento-0.1.44.AppImage' }, '/home/h/Apps/Bento-0.1.45.AppImage');
    renamed.adapter.restart();
    expect(renamed.relaunch).toHaveBeenCalledWith({ execPath: '/home/h/Apps/Bento-0.1.45.AppImage', args: ['--no-sandbox'] });
  });

  it('quando o instalador reabre o app (Windows), ele só sai: reabrir por aqui abriria a versão velha no meio da troca', () => {
    const { adapter, calls } = setup({}, null, { installerReopens: true });
    adapter.restart();
    expect(calls).toEqual(['shutdown', 'install', 'exit 0']);
  });

  it('no Portable, ou com o instalador barrado, a troca é da pessoa: abre a página de download', () => {
    expect(setup({}).adapter.updatesByHand()).toBe(false);
    const { adapter, calls } = setup({}, null, { byHand: true });
    expect(adapter.updatesByHand()).toBe(true);
    adapter.openDownloadPage();
    expect(calls).toEqual(['página']);
  });

  it('fora do AppImage usa o padrão do Electron', () => {
    expect(relaunchOptions({}, ['electron', '.'], null)).toEqual({});
  });
});
