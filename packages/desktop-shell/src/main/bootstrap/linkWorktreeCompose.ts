import fs from 'node:fs/promises';
import path from 'node:path';
import { baseSessionName, sameDirectory } from '@bento/core-domain';
import { type BentoDiagnosticsLogger } from '../features/diagnostics';
import { type JsonFileTaskTabRepository, type SessionTerminals } from '../features/task-tabs';
import { type WorktreeComposeEnvAdapter } from '../features/worktree-compose';

/**
 * Liga o compose compartilhado (R69) às sessões tmux de aba aberta numa worktree de repositório único
 * (`.git` arquivo): worktree do `create_worktree` aberta pelo `open_tab` ou adotada. Todas as sessões
 * da aba (terminal, `_claude`, `_cmd<n>`) nascem com o mesmo ambiente; pasta normal não muda nada.
 */
export function linkWorktreeCompose(
  terminal: Pick<SessionTerminals, 'setSessionEnvironment'>,
  compose: WorktreeComposeEnvAdapter,
  tabs: JsonFileTaskTabRepository,
  logger?: Pick<BentoDiagnosticsLogger, 'info'>
): void {
  terminal.setSessionEnvironment(async (request) => {
    const gitEntry = await fs.stat(path.join(request.workingDirectory, '.git')).catch(() => null);
    if (!gitEntry?.isFile()) {
      return {};
    }
    const base = baseSessionName(request.sessionName);
    const tab = (await tabs.findAll()).find((candidate) => candidate.tmuxSessionName === base);
    if (!tab || !sameDirectory(tab.workspaceDirectory, request.workingDirectory)) {
      return {};
    }
    const result = await compose.envFor({ tabId: tab.id, directory: request.workingDirectory, tabIndex: tab.index, portOffset: tab.portOffset });
    logger?.info({ scope: 'resources', event: 'compose.worktree_env', message: result.notice });
    return { ...result.environment };
  });
}
