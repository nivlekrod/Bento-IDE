import { describe, expect, it, vi } from 'vitest';
import { type AppRestartGateway, type RestartPlaceRepository, type SavedRestartPlace } from '../domain/AppReleasePorts';
import { GetAppUpdateStatusUseCase, RestartForUpdateUseCase, TakeRestartPlaceUseCase } from './AppReleaseUseCases';

function setup(options: { readonly saveFails?: boolean; readonly stored?: SavedRestartPlace | null; readonly now?: number; readonly byHand?: boolean; readonly blocked?: boolean } = {}) {
  const calls: string[] = [];
  const app: AppRestartGateway = {
    runningVersion: () => '0.1.44',
    pendingVersion: () => '0.1.45',
    ensureInstallable: async () => {
      calls.push('conferir');
      if (options.blocked) {
        throw new Error('o Windows não deixou abrir o instalador');
      }
    },
    restart: vi.fn(() => calls.push('restart')),
    updatesByHand: () => options.byHand === true,
    openDownloadPage: vi.fn(() => calls.push('página'))
  };
  let stored = options.stored ?? null;
  const places: RestartPlaceRepository = {
    save: vi.fn(async (saved: SavedRestartPlace | null) => {
      if (options.saveFails) {
        throw new Error('disco cheio');
      }
      calls.push('save');
      stored = saved;
    }),
    take: vi.fn(async () => {
      const taken = stored;
      stored = null;
      return taken;
    })
  };
  const tab = { id: 't1', workspaceId: 'w1', projectId: 'p1' };
  const tabs = { findById: vi.fn(async (id: string) => (id === 't1' ? tab : null)) } as never;
  const deps = { app, places, tabs, now: () => options.now ?? 1000 };
  return { deps, app, places, calls, stored: () => stored };
}

describe('Atualização do Bento: aviso e reiniciar sem perder o lugar (R75)', () => {
  it('status traz a versão que roda e a baixada', () => {
    const { deps } = setup();
    expect(new GetAppUpdateStatusUseCase(deps).execute()).toEqual({ running: '0.1.44', pending: '0.1.45', byHand: false });
  });

  it('reiniciar guarda workspace, projeto e aba (do registro) antes de reiniciar', async () => {
    const { deps, calls, stored } = setup();
    await new RestartForUpdateUseCase(deps).execute('t1');
    expect(calls).toEqual(['conferir', 'save', 'restart']);
    expect(stored()).toEqual({ place: { workspaceId: 'w1', projectId: 'p1', tabId: 't1' }, savedAt: 1000 });
  });

  it('o Portable não se troca sozinho: o clique só abre a página de download', async () => {
    const { deps, calls } = setup({ byHand: true });
    expect(new GetAppUpdateStatusUseCase(deps).execute().byHand).toBe(true);
    await new RestartForUpdateUseCase(deps).execute('t1');
    expect(calls).toEqual(['página']);
  });

  it('sem aba (ou aba que sumiu) reabre na tela de Workspaces', async () => {
    const { deps, stored, app } = setup();
    await new RestartForUpdateUseCase(deps).execute('sumiu');
    expect(stored()).toBeNull();
    expect(app.restart).toHaveBeenCalledTimes(1);
  });

  it('versão que não dá para instalar agora: não guarda o lugar nem reinicia, e o motivo volta para a tela', async () => {
    const { deps, calls } = setup({ blocked: true });
    await expect(new RestartForUpdateUseCase(deps).execute('t1')).rejects.toThrow('não deixou abrir o instalador');
    expect(calls).toEqual(['conferir']);
  });

  it('sem conseguir guardar o lugar, não reinicia e avisa', async () => {
    const { deps, app } = setup({ saveFails: true });
    await expect(new RestartForUpdateUseCase(deps).execute('t1')).rejects.toThrow('não foi reiniciado');
    expect(app.restart).not.toHaveBeenCalled();
  });

  it('na abertura, o lugar vale uma vez só e só logo depois do reinício', async () => {
    const place = { workspaceId: 'w1', projectId: 'p1', tabId: 't1' };
    const fresh = setup({ stored: { place, savedAt: 1000 }, now: 61_000 });
    const take = new TakeRestartPlaceUseCase(fresh.deps);
    expect(await take.execute()).toEqual(place);
    expect(await take.execute()).toBeNull();
    const old = setup({ stored: { place, savedAt: 1000 }, now: 1000 + 6 * 60 * 1000 });
    expect(await new TakeRestartPlaceUseCase(old.deps).execute()).toBeNull();
  });
});
