import { app } from 'electron';
import { type TaskTabRepository } from '@bento/core-domain';
import { toolCatalogStamp } from '../features/ide-mcp';
import { type ClaudeLaunchStamps, JsonFileClaudeLaunchRepository, launchVersionIfStale, UNKNOWN_LAUNCH_VERSION } from '../features/task-tabs';
import { resolveEnvOrConfigFile } from './bentoPaths';

export interface ClaudeLaunchesWiring {
  readonly stamps: ClaudeLaunchStamps;
  /** Para o MCP: aviso (uma vez por aba nesta execução) ao Claude que abriu com o catálogo antigo. */
  readonly notice: (tabId: string) => Promise<string | null>;
}

function noticeText(version: string): string {
  const opened = version === UNKNOWN_LAUNCH_VERSION ? 'numa versão anterior do Bento' : `no Bento v${version}`;
  return (
    `Aviso do Bento: este Claude abriu ${opened} e não vê as ferramentas novas do bento-ide. Se faltar uma ferramenta ` +
    'do Bento, não diga só que está indisponível: diga à pessoa para reabrir o Claude na mesma conversa (o ↺ do ' +
    'Claude, laranja na barra) ou reiniciar o Bento se houver o aviso de versão nova.'
  );
}

/** Com que Bento o Claude de cada aba nasceu (R75); na abertura, saem as marcas de abas fechadas. */
export function buildClaudeLaunches(tabs: Pick<TaskTabRepository, 'findAll'>): ClaudeLaunchesWiring {
  const repo = new JsonFileClaudeLaunchRepository(resolveEnvOrConfigFile('BENTO_CLAUDE_LAUNCHES_PATH', 'claude-launches.json'));
  void tabs
    .findAll()
    .then((all) => repo.forgetExcept(new Set(all.map((tab) => tab.id))))
    .catch(() => undefined);
  const current = { appVersion: app.getVersion(), tools: toolCatalogStamp() };
  const warned = new Set<string>();
  const notice = async (tabId: string): Promise<string | null> => {
    if (warned.has(tabId)) {
      return null;
    }
    const stamp = await repo.read(tabId);
    const version = stamp ? launchVersionIfStale(stamp, current) : UNKNOWN_LAUNCH_VERSION;
    if (!version) {
      return null;
    }
    warned.add(tabId);
    return noticeText(version);
  };
  return { stamps: { current, read: (tabId) => repo.read(tabId), write: (tabId, stamp) => repo.write(tabId, stamp) }, notice };
}
