import { RestoreAfterRebootUseCase, type ToolsSettingsDto } from '@bento/core-domain';
import { readSecrets, scrubSecrets } from '../features/browser-flows';
import { type CommandHistory, type CommandMirror, CommandRerun } from '../features/command-mirror';
import { type BentoDiagnosticsLogger } from '../features/diagnostics';
import { type JsonFileTaskTabRepository, SessionSnapshots, type SessionTerminals } from '../features/task-tabs';
import { resolveEnvOrConfigFile } from './bentoPaths';
import { systemSessions } from './systemSessions';

export interface SessionRestoreWiringDeps {
  readonly terminalGateway: SessionTerminals;
  readonly taskTabRepo: JsonFileTaskTabRepository;
  readonly mirror: CommandMirror;
  readonly history: CommandHistory;
  readonly settings: () => Promise<ToolsSettingsDto>;
  /** Avisa a view da aba que o histórico mudou (interrompidos, "Rodar de novo"). */
  readonly recorded: (tabId: string) => void;
  readonly logger?: Pick<BentoDiagnosticsLogger, 'info' | 'error'>;
}

/**
 * Volta depois de reiniciar o computador (R65): fotos das telas em `<config do Bento>/session-snapshots`
 * (0700/0600, segredos da aba trocados; `BENTO_SESSION_SNAPSHOTS_DIR` sobrescreve), "Rodar de novo"
 * e, uma vez na abertura, o `RestoreAfterRebootUseCase`. No log só contagens (R64).
 */
export function buildSessionRestore(deps: SessionRestoreWiringDeps): { readonly snapshots: SessionSnapshots; readonly rerun: CommandRerun } {
  const snapshots = new SessionSnapshots({
    root: resolveEnvOrConfigFile('BENTO_SESSION_SNAPSHOTS_DIR', 'session-snapshots'),
    screens: systemSessions.screens,
    tabs: () => deps.taskTabRepo.findAll(),
    secrets: readSecrets,
    scrub: scrubSecrets
  });
  const rerun = new CommandRerun({
    tabOf: (tabId) => deps.taskTabRepo.findById(tabId),
    terminals: deps.terminalGateway,
    numbers: deps.mirror.numbers,
    adopt: (tabId, session) => deps.mirror.adopt(tabId, session),
    history: deps.history,
    recorded: deps.recorded
  });
  void restoreOnce(deps, snapshots, rerun);
  return { snapshots, rerun };
}

async function restoreOnce(deps: SessionRestoreWiringDeps, snapshots: SessionSnapshots, rerun: CommandRerun): Promise<void> {
  try {
    const tabs = await deps.taskTabRepo.findAll();
    await snapshots.pruneExcept(new Set(tabs.map((tab) => tab.id)));
    const enabled = (await deps.settings()).restoreAfterReboot;
    const useCase = new RestoreAfterRebootUseCase(deps.taskTabRepo, { terminal: deps.terminalGateway, snapshots, commands: deps.history, rerunner: rerun });
    const result = await useCase.execute({ enabled });
    await snapshots.refresh();
    if (result.rebooted) {
      deps.logger?.info({
        scope: 'task-tabs',
        event: 'restore.after_reboot',
        message: `Restauração depois de reiniciar: ${result.screens} telas, ${result.interrupted} comandos interrompidos, ${result.restarted} religados`,
        details: { ...result, enabled }
      });
    }
  } catch (error: unknown) {
    deps.logger?.error({ scope: 'task-tabs', event: 'restore.after_reboot_failed', message: 'Falha ao restaurar depois de reiniciar', error });
  }
}
