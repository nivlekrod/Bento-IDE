import { type TaskTabRepository } from '../../task-tabs';
import { type AppRestartGateway, type RestartPlace, type RestartPlaceRepository } from '../domain/AppReleasePorts';
import { type AppUpdateStatusDto } from './AppUpdateDto';

/** Lugar guardado vale só para a abertura logo depois do reinício. */
const RESTART_PLACE_TTL_MS = 5 * 60 * 1000;

export interface AppReleaseDeps {
  readonly app: AppRestartGateway;
  readonly places: RestartPlaceRepository;
  readonly tabs: Pick<TaskTabRepository, 'findById'>;
  readonly now?: () => number;
}

function nowOf(deps: AppReleaseDeps): number {
  return deps.now?.() ?? Date.now();
}

export class GetAppUpdateStatusUseCase {
  public constructor(private readonly deps: AppReleaseDeps) {}

  public execute(): AppUpdateStatusDto {
    return { running: this.deps.app.runningVersion(), pending: this.deps.app.pendingVersion(), byHand: this.deps.app.updatesByHand() };
  }
}

/**
 * "Reiniciar agora" (R75): guarda onde a pessoa está (a aba diz o workspace e o projeto, conferidos no
 * registro) e só então reinicia. Sem conseguir guardar, ou com a versão nova barrada, não reinicia: a falha
 * volta para a tela. O Portable não se troca sozinho: abre a página de download.
 */
export class RestartForUpdateUseCase {
  public constructor(private readonly deps: AppReleaseDeps) {}

  public async execute(tabId: string | null): Promise<void> {
    if (this.deps.app.updatesByHand()) {
      this.deps.app.openDownloadPage();
      return;
    }
    await this.deps.app.ensureInstallable();
    const tab = tabId ? await this.deps.tabs.findById(tabId) : null;
    const place: RestartPlace | null = tab ? { workspaceId: tab.workspaceId, projectId: tab.projectId, tabId: tab.id } : null;
    try {
      await this.deps.places.save(place ? { place, savedAt: nowOf(this.deps) } : null);
    } catch {
      throw new Error('Não deu para guardar onde você estava; o Bento não foi reiniciado.');
    }
    this.deps.app.restart();
  }
}

/** Na abertura, uma vez: o lugar do reinício, se ele acabou de acontecer. */
export class TakeRestartPlaceUseCase {
  public constructor(private readonly deps: AppReleaseDeps) {}

  public async execute(): Promise<RestartPlace | null> {
    const saved = await this.deps.places.take().catch(() => null);
    if (!saved) {
      return null;
    }
    const age = nowOf(this.deps) - saved.savedAt;
    return age >= 0 && age <= RESTART_PLACE_TTL_MS ? saved.place : null;
  }
}
