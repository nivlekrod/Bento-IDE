import { relativeLabel } from '../../../shared';
import { type TaskTab, TaskTabNotFoundError, type TaskTabRepository } from '../../task-tabs';
import { type Workspace, type WorkspaceRepository } from '../../workspaces';
import { indexPanes, type SessionPaneState, summarizeTabSessions, type TabSessionStateGateway } from '../domain/TabSessionStates';
import { type OpenTabDto, type OpenTabsDto, type OpenTabsWorkspaceDto } from './OpenTabsDto';

/** Teto de abas na resposta do `list_tabs` (ela vai para o modelo). */
export const OPEN_TABS_LIMIT = 50;

export interface ListOpenTabsInput {
  readonly callerTabId: string;
  /** false = só o workspace da aba que pergunta. */
  readonly all: boolean;
  readonly visibleTabId: string | null;
}

export interface ListOpenTabsDeps {
  readonly tabs: TaskTabRepository;
  readonly workspaces: WorkspaceRepository;
  readonly sessions: TabSessionStateGateway;
  readonly limit?: number;
}

interface Group {
  readonly workspace: Workspace | undefined;
  readonly id: string;
  readonly tabs: ReadonlyArray<TaskTab>;
}

/**
 * Abas do registro (nunca sessões soltas do tmux) com o estado das sessões delas, agrupadas por
 * workspace. Só lê: uma leitura do registro, uma dos workspaces e uma do tmux para todas (R76).
 */
export class ListOpenTabsUseCase {
  public constructor(private readonly deps: ListOpenTabsDeps) {}

  public async execute(input: ListOpenTabsInput): Promise<OpenTabsDto> {
    const caller = await this.deps.tabs.findById(input.callerTabId);
    if (!caller) {
      throw new TaskTabNotFoundError(input.callerTabId);
    }
    const [registry, workspaces, panes] = await Promise.all([this.deps.tabs.findAll(), this.deps.workspaces.findAll(), this.deps.sessions.readAll()]);
    const scoped = input.all ? registry : registry.filter((tab) => tab.workspaceId === caller.workspaceId);
    const groups = groupByWorkspace(scoped, workspaces, caller.workspaceId);
    const bySession = indexPanes(panes);
    let room = this.deps.limit ?? OPEN_TABS_LIMIT;
    const result: OpenTabsWorkspaceDto[] = [];
    for (const group of groups) {
      const kept = group.tabs.slice(0, Math.max(room, 0));
      room -= kept.length;
      result.push(toWorkspaceDto(group, kept.map((tab) => toTabDto(tab, { group, input, bySession }))));
    }
    return { workspaces: result, total: scoped.length, shown: result.reduce((sum, item) => sum + item.tabs.length, 0) };
  }
}

/** Workspace da aba que pergunta primeiro; depois a ordem da barra; abas pelo projeto e pelo número. */
function groupByWorkspace(tabs: ReadonlyArray<TaskTab>, workspaces: ReadonlyArray<Workspace>, callerWorkspaceId: string): Group[] {
  const order = new Map(workspaces.map((workspace, position) => [workspace.id, position]));
  const ids = [...new Set(tabs.map((tab) => tab.workspaceId))].sort(
    (left, right) => Number(right === callerWorkspaceId) - Number(left === callerWorkspaceId) || (order.get(left) ?? Infinity) - (order.get(right) ?? Infinity)
  );
  return ids.map((id) => {
    const workspace = workspaces.find((item) => item.id === id);
    const projectOrder = (tab: TaskTab) => workspace?.projects.findIndex((project) => project.id === tab.projectId) ?? 0;
    const own = tabs.filter((tab) => tab.workspaceId === id).sort((left, right) => projectOrder(left) - projectOrder(right) || left.index - right.index);
    return { workspace, id, tabs: own };
  });
}

function toWorkspaceDto(group: Group, tabs: ReadonlyArray<OpenTabDto>): OpenTabsWorkspaceDto {
  return {
    id: group.id,
    name: group.workspace?.name.value ?? group.id,
    folders: group.workspace?.projects.map((project) => project.path.value) ?? [],
    count: group.tabs.length,
    tabs
  };
}

interface TabDtoScope {
  readonly group: Group;
  readonly input: ListOpenTabsInput;
  readonly bySession: ReadonlyMap<string, ReadonlyArray<SessionPaneState>>;
}

/** Pasta relativa e, com mais de um projeto no workspace, o nome do da aba. */
function placeOf(tab: TaskTab, group: Group): { readonly dir: string; readonly project: string | null } {
  const projects = group.workspace?.projects ?? [];
  const project = projects.find((item) => item.id === tab.projectId);
  return { dir: project ? relativeLabel(tab.workspaceDirectory, project.path.value) : tab.workspaceDirectory, project: projects.length > 1 ? (project?.name ?? null) : null };
}

function toTabDto(tab: TaskTab, scope: TabDtoScope): OpenTabDto {
  const { dir, project } = placeOf(tab, scope.group);
  return {
    id: tab.id,
    index: tab.index,
    title: tab.title.value,
    current: tab.id === scope.input.callerTabId,
    visible: tab.id === scope.input.visibleTabId,
    dir,
    project,
    worktree: dir !== '.' || tab.checkouts.length > 0,
    branch: tab.branchName ?? tab.checkouts[0]?.branchName ?? null,
    ...summarizeTabSessions(tab.tmuxSessionName, scope.bySession)
  };
}
