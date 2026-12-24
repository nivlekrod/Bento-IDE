import path from 'node:path';
import { type ToolsSettingsDto } from '@bento/core-domain';
import { COMMAND_MIRROR_IPC_CHANNELS } from '../../shared/contracts/command-mirror-ipc';
import { readSecrets, scrubSecrets } from '../features/browser-flows';
import { ClaudeTaskOutputs, CommandHistory, CommandMirror, CommandMirrorIpcController, installShellHistoryHooks, pruneMirrorFiles, ShellCommandSpool } from '../features/command-mirror';
import { resolveEnvOrConfigFile } from './bentoPaths';
import { buildSessionRestore } from './buildSessionRestore';
import { systemFileWriters, systemSessions } from './systemSessions';
import { type BentoDiagnosticsLogger } from '../features/diagnostics';
import { type JsonFileTaskTabRepository, type LruWebContentsViewPool, type SessionSnapshots, type SessionTerminals } from '../features/task-tabs';

export interface CommandMirrorWiringDeps {
  readonly terminalGateway: SessionTerminals;
  readonly tmuxSocketPath: string;
  readonly taskTabRepo: JsonFileTaskTabRepository;
  readonly viewPool: LruWebContentsViewPool;
  readonly settings: () => Promise<ToolsSettingsDto>;
  readonly logger?: Pick<BentoDiagnosticsLogger, 'info' | 'error'>;
}

/**
 * Espelho dos comandos do Claude: os arquivos de espelho ficam ao lado do endereço das sessões (no
 * Linux, pasta 0700 em XDG_RUNTIME_DIR, que some ao desligar o PC).
 */
export function buildCommandMirror(deps: CommandMirrorWiringDeps): {
  readonly mirror: CommandMirror;
  readonly ipc: CommandMirrorIpcController;
  readonly history: CommandHistory;
  /** Fotos das telas para depois de reiniciar o computador (R65). */
  readonly snapshots: SessionSnapshots;
} {
  const history = buildCommandHistory(deps);
  const directory = path.join(path.dirname(deps.tmuxSocketPath), 'commands');
  const recorded = (tabId: string): void => deps.viewPool.sendToTab(tabId, COMMAND_MIRROR_IPC_CHANNELS.HISTORY_EVENT, null);
  const mirror = new CommandMirror({
    settings: deps.settings,
    tabOf: (tabId) => deps.taskTabRepo.findById(tabId),
    outputs: new ClaudeTaskOutputs(systemFileWriters),
    terminals: deps.terminalGateway,
    directory,
    opened: (tabId, session) => deps.viewPool.sendToTab(tabId, COMMAND_MIRROR_IPC_CHANNELS.OPENED_EVENT, session),
    closed: (tabId, sessionName) => deps.viewPool.sendToTab(tabId, COMMAND_MIRROR_IPC_CHANNELS.CLOSED_EVENT, sessionName),
    history,
    recorded
  });
  startShellHistory(deps, history, recorded);
  const { snapshots, rerun } = buildSessionRestore({ ...deps, mirror, history, recorded });
  void pruneMirrorFiles(directory, deps.terminalGateway).catch(() => undefined);
  const ipc = new CommandMirrorIpcController({
    mirror,
    tabIdForWebContents: (id) => deps.viewPool.tabIdForWebContents(id),
    socketPath: deps.tmuxSocketPath,
    history,
    rerunner: rerun
  });
  return { mirror, ipc, history, snapshots };
}

/**
 * Histórico de comandos de cada aba em `<config do Bento>/command-history` (0700/0600), com os
 * segredos da aba trocados. Na abertura, sai o histórico de abas que já não existem.
 */
function buildCommandHistory(deps: CommandMirrorWiringDeps): CommandHistory {
  const history = new CommandHistory({
    root: resolveEnvOrConfigFile('BENTO_COMMAND_HISTORY_DIR', 'command-history'),
    scrub: async (tabId, text) => {
      const tab = await deps.taskTabRepo.findById(tabId);
      return tab ? scrubSecrets(text, await readSecrets(tab.workspaceDirectory)) : text;
    }
  });
  void deps.taskTabRepo
    .findAll()
    .then((tabs) => history.pruneExcept(new Set(tabs.map((tab) => tab.id))))
    .catch(() => undefined);
  return history;
}

/**
 * Comandos digitados no terminal comum da aba (R71): os hooks vão antes de a restauração abrir
 * terminais, e a fila que eles escrevem vira histórico da aba (dona pela sessão).
 */
function startShellHistory(deps: CommandMirrorWiringDeps, history: CommandHistory, recorded: (tabId: string) => void): void {
  if (!installShellHistoryHooks(systemSessions.shellHistory)) {
    deps.logger?.error({ scope: 'command-mirror', event: 'shell_history.install_failed', message: 'Hooks do terminal comum não gravados: o terminal abre sem gravar comandos' });
    return;
  }
  const tabOfSession = async (sessionName: string): Promise<string | null> =>
    (await deps.taskTabRepo.findAll()).find((tab) => tab.tmuxSessionName === sessionName)?.id ?? null;
  new ShellCommandSpool({ directory: systemSessions.shellHistory.spoolDir, history, tabOfSession, recorded }).start();
}
