import { err, ok, pathKey, type Result } from '../../../shared';
import { type EnvironmentGateway } from '../domain/EnvironmentGateway';
import { type LruViewSlotPolicy } from '../domain/LruViewSlotPolicy';
import { isCommandSessionOf, sessionsOfTab } from '../domain/TabSessions';
import { type TaskTab } from '../domain/TaskTab';
import {
  DirtyWorktreeOnCloseError,
  TaskTabNotFoundError,
  UnsharedCommitsOnCloseError
} from '../domain/TaskTabErrors';
import { type TaskTabRepository } from '../domain/TaskTabRepository';
import { type TerminalSessionGateway } from '../domain/TerminalSessionGateway';
import { type WorktreeGateway } from '../domain/WorktreeGateway';
import { applyLruStatuses, type TaskTabDto, toTaskTabDto } from './TaskTabDto';

export interface CloseTaskTabInput {
  readonly tabId: string;
  readonly force?: boolean;
}

export interface CloseTaskTabOutput {
  readonly closedTabId: string;
  readonly nextActiveTabId: string | null;
  readonly remainingTabs: ReadonlyArray<TaskTabDto>;
  readonly mountedTabIds: ReadonlyArray<string>;
}

export type CloseTaskTabError =
  | TaskTabNotFoundError
  | DirtyWorktreeOnCloseError
  | UnsharedCommitsOnCloseError;

export interface CloseTaskTabGateways {
  readonly worktree: WorktreeGateway;
  readonly terminal: TerminalSessionGateway;
  /** Ambientes da pasta mãe: aviso de commits só na `bento/...`. */
  readonly environment?: EnvironmentGateway;
}

/**
 * Roda a limpeza pesada (tmux e `git worktree remove`) depois que a aba já saiu da lista: o X fecha
 * na hora. Quem monta decide onde vai o erro; sem ele, a limpeza roda antes e falha sobe na resposta.
 */
export type TeardownRunner = (teardown: () => Promise<void>) => void;

export class CloseTaskTabUseCase {
  public constructor(
    private readonly repository: TaskTabRepository,
    private readonly gateways: CloseTaskTabGateways,
    private readonly lruPolicy: LruViewSlotPolicy,
    private readonly runInBackground?: TeardownRunner
  ) {}

  public async execute(
    input: CloseTaskTabInput
  ): Promise<Result<CloseTaskTabOutput, CloseTaskTabError>> {
    const targetTab = await this.repository.findById(input.tabId);
    if (!targetTab) {
      return err(new TaskTabNotFoundError(input.tabId));
    }

    const removable = await this.removableOf(targetTab);
    if (!input.force) {
      const blocked = await this.workAtRisk(targetTab, removable);
      if (blocked) {
        return err(blocked);
      }
    }

    if (this.runInBackground) {
      const output = await this.forget(targetTab);
      this.runInBackground(() => this.teardown(targetTab, removable));
      return ok(output);
    }
    await this.teardown(targetTab, removable);
    return ok(await this.forget(targetTab));
  }

  /** O que a aba apaga ao fechar, menos as pastas que outra aba do projeto usa (várias abas na mesma worktree). */
  private async removableOf(tab: TaskTab): Promise<ReadonlyArray<string>> {
    const others = (await this.repository.findByProject(tab.projectId)).filter((other) => other.id !== tab.id);
    const used = new Set(others.flatMap((other) => [other.workspaceDirectory, ...other.checkouts.map((checkout) => checkout.directory)]).map(pathKey));
    return tab.removableDirectories.filter((directory) => !used.has(pathKey(directory)));
  }

  /** Mata o tmux antes: processo com a pasta aberta atrapalharia apagar a worktree. */
  private async teardown(tab: TaskTab, removable: ReadonlyArray<string>): Promise<void> {
    const listed = await this.gateways.terminal.listSessions().catch(() => []);
    const commands = listed.filter((name) => isCommandSessionOf(tab.tmuxSessionName, name));
    for (const session of [...sessionsOfTab(tab.tmuxSessionName), ...commands]) {
      await this.gateways.terminal.killSession(session);
    }
    await this.removeWorktrees(tab, removable);
  }

  /** Trabalho que o X apagaria: alteração não commitada (R20) ou commit só na branch da worktree. */
  private async workAtRisk(tab: TaskTab, removable: ReadonlyArray<string>): Promise<CloseTaskTabError | null> {
    for (const directory of removable) {
      if (await this.gateways.worktree.hasUncommittedChanges(directory)) {
        return new DirtyWorktreeOnCloseError(tab.id, directory);
      }
    }
    const checkouts = tab.checkouts.filter((checkout) => removable.includes(checkout.directory));
    const unshared =
      checkouts.length > 0 && this.gateways.environment ? await this.gateways.environment.unsharedCommits(checkouts) : [];
    return unshared.length > 0 ? new UnsharedCommitsOnCloseError(tab.id, unshared) : null;
  }

  /**
   * Remove as worktrees da aba. Se uma falhar, as outras seguem e o erro sobe com a aba ainda
   * registrada: fechar de novo tenta só o que sobrou.
   */
  private async removeWorktrees(tab: TaskTab, removable: ReadonlyArray<string>): Promise<void> {
    const branchOf = new Map(tab.checkouts.map((checkout) => [checkout.directory, checkout.branchName]));
    const failures: unknown[] = [];
    for (const directory of removable) {
      await this.gateways.worktree.remove(directory, branchOf.get(directory) ?? tab.branchName).catch((error: unknown) => {
        failures.push(error);
      });
    }
    if (failures.length > 0) {
      throw failures[0];
    }
  }

  private async forget(targetTab: TaskTab): Promise<CloseTaskTabOutput> {
    await this.repository.delete(targetTab.id);
    const mountedAfterRemove = this.lruPolicy.remove(targetTab.id);
    const remainingTabs = await this.repository.findByProject(targetTab.projectId);
    const nextTab = remainingTabs[remainingTabs.length - 1] ?? null;
    if (!nextTab) {
      return { closedTabId: targetTab.id, nextActiveTabId: null, remainingTabs: [], mountedTabIds: mountedAfterRemove };
    }
    const decision = this.lruPolicy.touch(nextTab.id, nextTab.workspaceId);
    applyLruStatuses(remainingTabs, decision);
    await this.repository.saveMany(remainingTabs);
    return {
      closedTabId: targetTab.id,
      nextActiveTabId: nextTab.id,
      remainingTabs: remainingTabs.map(toTaskTabDto),
      mountedTabIds: decision.mountedTabIds
    };
  }
}
