import os from 'node:os';
import {
  DEFAULT_MAX_ACTIVE_VIEWS,
  PreloadTabViewUseCase,
  type TaskTabRepository,
  type TerminalSessionGateway,
  viewLimitForAvailableMemory
} from '@bento/core-domain';
import { type BentoDiagnosticsLogger } from '../features/diagnostics';
import {
  type LruWebContentsViewPool,
  reapOrphanTheiaBackends,
  TabViewPreloadIpcController,
  TheiaBackendProcessManager
} from '../features/task-tabs';
import { type BentoPaths, resolveEnvOrConfigFile, resolveTheiaAppDir } from './bentoPaths';
import { systemProcessTrees } from './systemBrowser';
import { systemSessions } from './systemSessions';

/** Backend do Theia com porta preferida gravada na config (mesma origem = cache do `bundle.js` e layout). */
export function theiaBackendOf(paths: BentoPaths): TheiaBackendProcessManager {
  const files = {
    tabsFilePath: paths.tabsPath,
    sessionEnvironment: systemSessions.viewerEnvironment,
    claudeAccountsPath: paths.claudeAccountsPath,
    portFile: resolveEnvOrConfigFile('BENTO_THEIA_PORT_PATH', 'theia-port.json')
  };
  return new TheiaBackendProcessManager(resolveTheiaAppDir(), files, systemProcessTrees);
}

/**
 * Backends do Theia de um Bento anterior que sobraram vivos (sem o app, PPID 1) saem antes de subir o
 * deste: seguram memória, a montagem do AppImage antigo e a porta gravada (R78). Falha só vai para o log.
 * Onde o sistema encerra o Theia junto com o Bento (Windows), não há o que procurar.
 */
async function reapOrphanBackends(theiaBackend: TheiaBackendProcessManager, logger: BentoDiagnosticsLogger): Promise<void> {
  if (!systemProcessTrees.outlivesApp) {
    return;
  }
  try {
    const keepPids = theiaBackend.pid ? [theiaBackend.pid] : [];
    const killed = await reapOrphanTheiaBackends({ ownTheiaDir: resolveTheiaAppDir(), keepPids, killGroup: systemProcessTrees.kill });
    if (killed > 0) {
      logger.warn({ scope: 'task-tabs', event: 'theia.orphans_reaped', message: `Backends do Theia órfãos encerrados: ${killed}` });
    }
  } catch (error: unknown) {
    logger.warn({ scope: 'task-tabs', event: 'theia.orphans_reap_failed', message: 'Falha ao procurar backends do Theia órfãos', error });
  }
}

/**
 * O Theia sobe junto com o app, sem esperar: o frontend fica bem mais lento quando abre logo depois
 * do backend (Theia #9868). Antes, os órfãos de um Bento anterior saem. Falha só vai para o log: a primeira aba tenta de novo.
 */
export function startTheiaEarly(theiaBackend: TheiaBackendProcessManager, logger: BentoDiagnosticsLogger): void {
  void reapOrphanBackends(theiaBackend, logger).then(() => {
    const started = Date.now();
    return theiaBackend
      .ensureStarted()
      .then(() => {
        logger.timing('theia.backend_early', Date.now() - started);
        if (theiaBackend.portChoice?.source === 'new') {
          logger.warn({ scope: 'task-tabs', event: 'theia.port_new', message: 'Porta do Theia nova (a gravada estava ocupada ou não existia): o cache do editor recomeça.' });
        }
      })
      .catch((error: unknown) => {
        logger.error({ scope: 'task-tabs', event: 'theia.early_start_failed', message: 'Falha ao subir o Theia na abertura', error });
      });
  });
}

export interface ViewPreloadDeps {
  readonly taskTabRepo: TaskTabRepository;
  readonly terminalGateway: TerminalSessionGateway;
  readonly theiaBackend: TheiaBackendProcessManager;
  readonly viewPool: LruWebContentsViewPool;
  readonly logger: BentoDiagnosticsLogger;
}

/** Pré-carga da view antes do clique; nunca com memória apertada (abaixo do degrau cheio do LRU). */
export function buildViewPreload(deps: ViewPreloadDeps): TabViewPreloadIpcController {
  return new TabViewPreloadIpcController({
    preloadTabView: new PreloadTabViewUseCase(deps.taskTabRepo, deps.terminalGateway),
    theiaBackend: deps.theiaBackend,
    viewPool: deps.viewPool,
    memoryAllowsPreload: () => viewLimitForAvailableMemory(os.freemem()) === DEFAULT_MAX_ACTIVE_VIEWS,
    logger: deps.logger
  });
}
