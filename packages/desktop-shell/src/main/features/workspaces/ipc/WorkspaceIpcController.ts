import path from 'node:path';
import { z } from 'zod';
import {
  type AttachProjectFolderUseCase,
  type CreateWorkspaceUseCase,
  type DeleteWorkspaceUseCase,
  type FolderPickerGateway,
  type ListProjectBranchesUseCase,
  type ListProjectRepositoriesUseCase,
  type ListWorkspacesUseCase,
  type ReleaseProjectTabsUseCase,
  type RemoveProjectFromWorkspaceUseCase,
  type SetProjectMainBranchesUseCase,
  type SetProjectRepositorySettingsUseCase,
  type SetProjectSharedPathsUseCase,
  type ReorderWorkspacesUseCase,
  type SetWorkspaceColorUseCase,
  WORKSPACE_COLORS,
  type WorkspaceDto
} from '@bento/core-domain';
import {
  type IpcResponse,
  WORKSPACE_IPC_CHANNELS
} from '../../../../shared/contracts/workspaces-ipc';
import { fromDomainResult, registerIpcHandler } from '../../../shared/ipcRespond';

const UNEXPECTED_MESSAGE = 'Erro inesperado ao processar operação.';

const createSchema = z.object({ name: z.string() });
const workspaceIdSchema = z.object({ workspaceId: z.string().min(1) });
const removeProjectSchema = z.object({
  workspaceId: z.string().min(1),
  projectId: z.string().min(1)
});
const setMainBranchesSchema = removeProjectSchema.extend({
  branches: z.array(z.string().min(1)).max(200)
});
const listBranchesSchema = removeProjectSchema.extend({
  repositoryPath: z.string().min(1).max(1024).optional()
});
const setRepositorySettingsSchema = removeProjectSchema.extend({
  settings: z
    .record(
      z.string().min(1).max(1024),
      z.object({ enabled: z.boolean(), mainBranches: z.array(z.string().min(1)).max(200) })
    )
    .refine((map) => Object.keys(map).length <= 500)
});
const setSharedPathsSchema = removeProjectSchema.extend({
  paths: z.array(z.string().min(1)).max(100)
});
const pickSharedPathSchema = z.object({ projectPath: z.string().min(1) });
const reorderSchema = z.object({ orderedIds: z.array(z.string().min(1).max(200)).max(500) });
const setColorSchema = z.object({ workspaceId: z.string().min(1), color: z.enum(WORKSPACE_COLORS).nullable() });

function toRelativeInside(root: string, picked: string): string | null {
  const relative = path.relative(root, picked);
  const outside = relative.length === 0 || relative.startsWith('..') || path.isAbsolute(relative);
  return outside ? null : relative.split(path.sep).join('/');
}

export interface WorkspaceIpcControllerDeps {
  readonly listWorkspaces: ListWorkspacesUseCase;
  readonly createWorkspace: CreateWorkspaceUseCase;
  readonly attachProjectFolder: AttachProjectFolderUseCase;
  readonly removeProject: RemoveProjectFromWorkspaceUseCase;
  readonly deleteWorkspace: DeleteWorkspaceUseCase;
  readonly folderPicker: FolderPickerGateway;
  readonly listProjectBranches: ListProjectBranchesUseCase;
  readonly listProjectRepositories: ListProjectRepositoriesUseCase;
  readonly setProjectMainBranches: SetProjectMainBranchesUseCase;
  readonly setProjectRepositorySettings: SetProjectRepositorySettingsUseCase;
  readonly setProjectSharedPaths: SetProjectSharedPathsUseCase;
  readonly reorderWorkspaces: ReorderWorkspacesUseCase;
  readonly setWorkspaceColor: SetWorkspaceColorUseCase;
  /** Fecha as abas (worktree + branch + tmux) antes de remover; aba suja bloqueia (R20). */
  readonly projectTabs: { release: ReleaseProjectTabsUseCase['execute'] };
}

export class WorkspaceIpcController {
  public constructor(private readonly deps: WorkspaceIpcControllerDeps) {}

  public register(): void {
    this.registerWorkspaceHandlers();
    this.registerProjectHandlers();
  }

  private registerWorkspaceHandlers(): void {
    this.registerHandler(WORKSPACE_IPC_CHANNELS.LIST, async () => {
      const items = await this.deps.listWorkspaces.execute();
      return { ok: true, data: items };
    });

    this.registerHandler(WORKSPACE_IPC_CHANNELS.CREATE, async (payload) => {
      const parsed = createSchema.parse(payload);
      return fromDomainResult(await this.deps.createWorkspace.execute(parsed));
    });

    this.registerHandler<WorkspaceDto | null>(
      WORKSPACE_IPC_CHANNELS.PICK_AND_ATTACH_PROJECT,
      async (payload) => {
      const parsed = workspaceIdSchema.parse(payload);
      const selectedFolder = await this.deps.folderPicker.pickFolder();
      if (!selectedFolder) {
        return { ok: true, data: null };
      }
      return fromDomainResult(
        await this.deps.attachProjectFolder.execute({
          workspaceId: parsed.workspaceId,
          folderPath: selectedFolder
        })
      );
    });

    this.registerHandler(WORKSPACE_IPC_CHANNELS.REORDER, async (payload) =>
      fromDomainResult(await this.deps.reorderWorkspaces.execute(reorderSchema.parse(payload)))
    );

    this.registerHandler(WORKSPACE_IPC_CHANNELS.SET_COLOR, async (payload) =>
      fromDomainResult(await this.deps.setWorkspaceColor.execute(setColorSchema.parse(payload)))
    );

    this.registerHandler(WORKSPACE_IPC_CHANNELS.DELETE, async (payload) => {
      const parsed = workspaceIdSchema.parse(payload);
      const workspace = (await this.deps.listWorkspaces.execute()).find((item) => item.id === parsed.workspaceId);
      const released = await this.deps.projectTabs.release(workspace?.projects.map((project) => project.id) ?? []);
      if (!released.ok) {
        return fromDomainResult(released);
      }
      return fromDomainResult(await this.deps.deleteWorkspace.execute(parsed));
    });
  }

  private registerProjectHandlers(): void {
    this.registerHandler(WORKSPACE_IPC_CHANNELS.REMOVE_PROJECT, async (payload) => {
      const parsed = removeProjectSchema.parse(payload);
      const released = await this.deps.projectTabs.release([parsed.projectId]);
      if (!released.ok) {
        return fromDomainResult(released);
      }
      return fromDomainResult(await this.deps.removeProject.execute(parsed));
    });

    this.registerHandler(WORKSPACE_IPC_CHANNELS.LIST_PROJECT_BRANCHES, async (payload) => {
      const parsed = listBranchesSchema.parse(payload);
      return fromDomainResult(await this.deps.listProjectBranches.execute(parsed));
    });

    this.registerHandler(WORKSPACE_IPC_CHANNELS.LIST_PROJECT_REPOSITORIES, async (payload) => {
      const parsed = removeProjectSchema.parse(payload);
      return fromDomainResult(await this.deps.listProjectRepositories.execute(parsed));
    });

    this.registerHandler(WORKSPACE_IPC_CHANNELS.SET_MAIN_BRANCHES, async (payload) => {
      const parsed = setMainBranchesSchema.parse(payload);
      return fromDomainResult(await this.deps.setProjectMainBranches.execute(parsed));
    });

    this.registerHandler(WORKSPACE_IPC_CHANNELS.SET_REPOSITORY_SETTINGS, async (payload) => {
      const parsed = setRepositorySettingsSchema.parse(payload);
      return fromDomainResult(await this.deps.setProjectRepositorySettings.execute(parsed));
    });

    this.registerHandler(WORKSPACE_IPC_CHANNELS.SET_SHARED_PATHS, async (payload) => {
      const parsed = setSharedPathsSchema.parse(payload);
      return fromDomainResult(await this.deps.setProjectSharedPaths.execute(parsed));
    });

    this.registerHandler<string | null>(WORKSPACE_IPC_CHANNELS.PICK_SHARED_PATH, async (payload) => {
      const { projectPath } = pickSharedPathSchema.parse(payload);
      const picked = await this.deps.folderPicker.pickFolder({
        title: 'Pasta a enviar para cada worktree',
        buttonLabel: 'Enviar às worktrees',
        defaultPath: projectPath
      });
      if (!picked) {
        return { ok: true, data: null };
      }
      const relative = toRelativeInside(projectPath, picked);
      if (!relative) {
        return {
          ok: false,
          error: { code: 'PATH_OUTSIDE_PROJECT', message: 'Escolha uma pasta dentro do projeto.' }
        };
      }
      return { ok: true, data: relative };
    });
  }

  private registerHandler<T>(channel: string, handler: (payload: unknown) => Promise<IpcResponse<T>>): void {
    registerIpcHandler(channel, handler, { fallbackMessage: UNEXPECTED_MESSAGE });
  }
}
