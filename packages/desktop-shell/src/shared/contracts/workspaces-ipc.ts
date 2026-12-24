import { type AppUpdateBridgeApi } from './app-update-ipc';
import { type AgentsBridgeApi } from './agents-ipc';
import { type ProjectSkillsBridgeApi } from './project-skills-ipc';
import { type ResourcesBridgeApi } from './resources-ipc';
import { type BrowserActivityBridgeApi } from './browser-activity-ipc';
import {
  type ProjectBranchesDto,
  type RepositoryDiscovery,
  type RepositorySettingsMap,
  type WorkspaceColor,
  type WorkspaceDto
} from '@bento/core-domain';
import { type ChatBridgeApi } from './chat-ipc';
import { type ClaudeAccountsBridgeApi } from './claude-accounts-ipc';
import { type CodeReviewBridgeApi } from './code-review-ipc';
import { type DiagnosticsBridgeApi } from './diagnostics-ipc';
import { type TaskTabsBridgeApi } from './task-tabs-ipc';
import { type ToolsSettingsBridgeApi } from './tools-settings-ipc';
import { type IpcResponse } from './ipc-response';
import { type WindowControlsBridgeApi } from './window-controls-ipc';

export const WORKSPACE_IPC_CHANNELS = {
  LIST: 'bento:workspaces:list',
  CREATE: 'bento:workspaces:create',
  PICK_AND_ATTACH_PROJECT: 'bento:workspaces:pick-and-attach-project',
  REMOVE_PROJECT: 'bento:workspaces:remove-project',
  DELETE: 'bento:workspaces:delete',
  LIST_PROJECT_BRANCHES: 'bento:workspaces:list-project-branches',
  LIST_PROJECT_REPOSITORIES: 'bento:workspaces:list-project-repositories',
  SET_MAIN_BRANCHES: 'bento:workspaces:set-main-branches',
  SET_REPOSITORY_SETTINGS: 'bento:workspaces:set-repository-settings',
  SET_SHARED_PATHS: 'bento:workspaces:set-shared-paths',
  PICK_SHARED_PATH: 'bento:workspaces:pick-shared-path',
  REORDER: 'bento:workspaces:reorder',
  SET_COLOR: 'bento:workspaces:set-color'
} as const;

export type { IpcErrorPayload, IpcFailure, IpcResponse, IpcSuccess } from './ipc-response';

export interface WorkspacesBridgeApi {
  list(): Promise<IpcResponse<ReadonlyArray<WorkspaceDto>>>;
  create(name: string): Promise<IpcResponse<WorkspaceDto>>;
  pickAndAttachProject(workspaceId: string): Promise<IpcResponse<WorkspaceDto | null>>;
  removeProject(workspaceId: string, projectId: string): Promise<IpcResponse<WorkspaceDto>>;
  delete(workspaceId: string): Promise<IpcResponse<void>>;
  /** `repositoryPath`: repositório filho da pasta mãe; ausente = a própria pasta vinculada. */
  listProjectBranches(
    workspaceId: string,
    projectId: string,
    repositoryPath?: string
  ): Promise<IpcResponse<ProjectBranchesDto>>;
  /** Repositórios Git dentro da pasta vinculada (pasta mãe com vários repositórios). */
  listProjectRepositories(
    workspaceId: string,
    projectId: string
  ): Promise<IpcResponse<RepositoryDiscovery>>;
  setMainBranches(
    workspaceId: string,
    projectId: string,
    branches: ReadonlyArray<string>
  ): Promise<IpcResponse<WorkspaceDto>>;
  /** Pasta mãe: quais filhos podem criar worktree e de quais branches (substitui o mapa salvo). */
  setRepositorySettings(
    workspaceId: string,
    projectId: string,
    settings: RepositorySettingsMap
  ): Promise<IpcResponse<WorkspaceDto>>;
  setSharedPaths(
    workspaceId: string,
    projectId: string,
    paths: ReadonlyArray<string>
  ): Promise<IpcResponse<WorkspaceDto>>;
  /** Nova ordem (todos os ids, cada um uma vez); devolve a lista já na ordem. */
  reorder(orderedIds: ReadonlyArray<string>): Promise<IpcResponse<ReadonlyArray<WorkspaceDto>>>;
  /** Linha de cor do workspace; null tira a cor. */
  setColor(workspaceId: string, color: WorkspaceColor | null): Promise<IpcResponse<WorkspaceDto>>;
  /** Abre o seletor dentro do projeto; devolve o caminho relativo ou null se cancelou. */
  pickSharedPath(projectPath: string): Promise<IpcResponse<string | null>>;
}

export interface BentoApi {
  readonly workspaces: WorkspacesBridgeApi;
  readonly taskTabs: TaskTabsBridgeApi;
  readonly claudeAccounts: ClaudeAccountsBridgeApi;
  readonly windowControls: WindowControlsBridgeApi;
  readonly codeReview: CodeReviewBridgeApi;
  readonly chat: ChatBridgeApi;
  readonly diagnostics: DiagnosticsBridgeApi;
  readonly agents: AgentsBridgeApi;
  readonly resources: ResourcesBridgeApi;
  readonly toolsSettings: ToolsSettingsBridgeApi;
  readonly projectSkills: ProjectSkillsBridgeApi;
  readonly browserActivity: BrowserActivityBridgeApi;
  readonly appUpdate: AppUpdateBridgeApi;
}

declare global {
  interface Window {
    readonly bentoApi: BentoApi;
  }
}
