import { type Result } from '../../../shared';
import { type TaskTabRepository } from '../../task-tabs';
import {
  addReminder,
  type ReminderOrigin,
  type ReminderPatch,
  updateReminder,
  type Workspace,
  WorkspaceNotFoundError,
  type WorkspaceReminder,
  type WorkspaceRepository
} from '../../workspaces';
import { type AgentBoardRepository, type BoardFlowNotifier } from '../domain/AgentBoardPorts';
import { type SceneElement } from '../domain/FlowBoardLayout';
import { planReminderCards } from '../domain/ReminderBoardCards';
import { applyReminderCards, cardsUpToDate, reminderEditsFromBoard } from '../domain/ReminderBoardSync';

/** Avisa a janela: a lista do ícone muda sem recarregar (mudou pelo MCP ou pelo Quadro). */
export interface ReminderNotifier {
  remindersChanged(workspaceId: string, reminders: ReadonlyArray<WorkspaceReminder>): void;
}

export interface WorkspaceRemindersDeps {
  readonly workspaces: WorkspaceRepository;
  readonly tabs: TaskTabRepository;
  readonly boards: AgentBoardRepository;
  readonly notifier: BoardFlowNotifier & ReminderNotifier;
  readonly newId: () => string;
  readonly now?: () => number;
}

/** De onde vem o pedido: a aba (MCP: só o workspace dela) ou o workspace (ícone, na janela). */
export type ReminderScope = { readonly tabId: string } | { readonly workspaceId: string };

interface StoredScene {
  readonly elements?: ReadonlyArray<SceneElement>;
  readonly [key: string]: unknown;
}

const EMPTY_SCENE = { type: 'excalidraw', version: 2, source: 'bento', elements: [], appState: {}, files: {} };

function unwrap<T>(result: Result<T, Error>): T {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

/**
 * Lembretes do workspace (R79): criar, editar, concluir, remover e listar, sempre no workspace do
 * escopo; cada mudança regrava os cartões da área "Lembretes" do Quadro. Um workspace por vez (fila).
 */
export class ManageWorkspaceRemindersUseCase {
  private readonly queues = new Map<string, Promise<unknown>>();

  public constructor(private readonly deps: WorkspaceRemindersDeps) {}

  public async list(scope: ReminderScope): Promise<ReadonlyArray<WorkspaceReminder>> {
    const { workspace } = await this.resolve(scope);
    return workspace.reminders;
  }

  public add(scope: ReminderScope, input: { readonly title: string; readonly text?: string | undefined }): Promise<WorkspaceReminder> {
    return this.change(scope, (workspace, origin) => {
      const created = unwrap(addReminder(workspace.reminders, { id: this.deps.newId(), ...input, createdAt: new Date(this.now()).toISOString(), origin }));
      return { list: [...workspace.reminders, created], reminder: created };
    });
  }

  public update(scope: ReminderScope, id: string, patch: ReminderPatch): Promise<WorkspaceReminder> {
    return this.change(scope, (workspace) => {
      const updated = unwrap(updateReminder(workspace.reminders, id, patch));
      return { list: workspace.reminders.map((item) => (item.id === id ? updated : item)), reminder: updated };
    });
  }

  public remove(scope: ReminderScope, id: string): Promise<WorkspaceReminder> {
    return this.change(scope, (workspace) => {
      const removed = unwrap(updateReminder(workspace.reminders, id, {}));
      return { list: workspace.reminders.filter((item) => item.id !== id), reminder: removed };
    });
  }

  /**
   * Quadro → lembrete: a cena que a janela acabou de gravar traz título ou texto editados num cartão.
   * Só o registro muda (o quadro já tem o texto; nada volta para ele), e a lista do ícone é avisada.
   */
  public async applyBoardEdits(workspaceId: string, scene: string): Promise<number> {
    if (!scene.includes('"bentoReminder"')) {
      return 0;
    }
    const elements = (JSON.parse(scene) as StoredScene).elements ?? [];
    return this.queued(workspaceId, async () => {
      const workspace = await this.requireWorkspace(workspaceId);
      let list = workspace.reminders;
      let changed = 0;
      for (const edit of reminderEditsFromBoard(elements, list)) {
        const updated = updateReminder(list, edit.id, edit);
        const before = list.find((item) => item.id === edit.id);
        if (updated.ok && JSON.stringify(updated.value) !== JSON.stringify(before)) {
          list = list.map((item) => (item.id === edit.id ? updated.value : item));
          changed += 1;
        }
      }
      if (changed > 0) {
        workspace.setReminders(list);
        await this.deps.workspaces.save(workspace);
        this.deps.notifier.remindersChanged(workspaceId, workspace.reminders);
      }
      return changed;
    });
  }

  /** Abrir o Quadro confere os cartões (ex.: tags antigas migradas ganham cartão na primeira vez). */
  public syncCards(workspaceId: string): Promise<void> {
    return this.queued(workspaceId, async () => this.syncBoard(await this.requireWorkspace(workspaceId)));
  }

  private change(
    scope: ReminderScope,
    apply: (workspace: Workspace, origin: ReminderOrigin) => { readonly list: ReadonlyArray<WorkspaceReminder>; readonly reminder: WorkspaceReminder }
  ): Promise<WorkspaceReminder> {
    return this.resolve(scope).then(({ workspace, origin }) =>
      this.queued(workspace.id, async () => {
        // Relido dentro da fila: outra mudança do mesmo workspace pode ter acabado de gravar.
        const fresh = await this.requireWorkspace(workspace.id);
        const { list, reminder } = apply(fresh, origin);
        fresh.setReminders(list);
        await this.deps.workspaces.save(fresh);
        await this.syncBoard(fresh);
        this.deps.notifier.remindersChanged(fresh.id, fresh.reminders);
        return reminder;
      })
    );
  }

  /** Regrava só os cartões dos lembretes no arquivo do Quadro e manda o mesmo para o quadro aberto. */
  private async syncBoard(workspace: Workspace): Promise<void> {
    const raw = await this.deps.boards.load(workspace.id);
    const scene: StoredScene = raw ? (JSON.parse(raw) as StoredScene) : EMPTY_SCENE;
    const existing = scene.elements ?? [];
    const now = this.now();
    const patch = planReminderCards(existing, workspace.reminders, now);
    if (cardsUpToDate(existing, patch)) {
      return;
    }
    await this.deps.boards.save(workspace.id, JSON.stringify({ ...scene, elements: applyReminderCards(existing, patch, now) }));
    this.deps.notifier.flowAdded(workspace.id, { elements: patch.elements, files: {}, removedIds: patch.removedIds, replace: true });
  }

  private async resolve(scope: ReminderScope): Promise<{ readonly workspace: Workspace; readonly origin: ReminderOrigin }> {
    if ('workspaceId' in scope) {
      return { workspace: await this.requireWorkspace(scope.workspaceId), origin: { kind: 'person' } };
    }
    const tab = await this.deps.tabs.findById(scope.tabId);
    if (!tab) {
      throw new Error('Aba não encontrada.');
    }
    return { workspace: await this.requireWorkspace(tab.workspaceId), origin: { kind: 'claude', tabName: tab.title.value } };
  }

  private async requireWorkspace(workspaceId: string): Promise<Workspace> {
    const workspace = await this.deps.workspaces.findById(workspaceId);
    if (!workspace) {
      throw new WorkspaceNotFoundError(workspaceId);
    }
    return workspace;
  }

  private queued<T>(workspaceId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(workspaceId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(run);
    this.queues.set(workspaceId, next);
    return next;
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}
