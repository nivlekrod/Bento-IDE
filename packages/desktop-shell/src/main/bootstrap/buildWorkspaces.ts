import {
  AttachProjectFolderUseCase,
  CreateWorkspaceUseCase,
  DeleteWorkspaceUseCase,
  type IdGenerator,
  ListProjectBranchesUseCase,
  ListProjectRepositoriesUseCase,
  ListWorkspacesUseCase,
  RemoveProjectFromWorkspaceUseCase,
  SetProjectMainBranchesUseCase,
  SetProjectRepositorySettingsUseCase,
  SetProjectSharedPathsUseCase,
  ReorderWorkspacesUseCase,
  SetWorkspaceColorUseCase,
  SetWorkspaceRemindersUseCase,
  type WorkspaceRepository
} from '@bento/core-domain';
import {
  ElectronFolderPickerGateway,
  FsRepositoryDiscoveryAdapter,
  GitCliBranchAdapter,
  WorkspaceIpcController
} from '../features/workspaces';
import { type ProjectTabsReleaser } from './buildTaskTabs';
import { systemGit } from './systemGit';

/** Workspaces e projetos: casos de uso ligados ao repositório e ao seletor de pastas. */
export function buildWorkspaces(
  workspaceRepo: WorkspaceRepository,
  idGenerator: IdGenerator,
  projectTabs: ProjectTabsReleaser
): WorkspaceIpcController {
  return new WorkspaceIpcController({
    listWorkspaces: new ListWorkspacesUseCase(workspaceRepo),
    createWorkspace: new CreateWorkspaceUseCase(workspaceRepo, idGenerator),
    attachProjectFolder: new AttachProjectFolderUseCase(workspaceRepo, idGenerator),
    removeProject: new RemoveProjectFromWorkspaceUseCase(workspaceRepo),
    deleteWorkspace: new DeleteWorkspaceUseCase(workspaceRepo),
    folderPicker: new ElectronFolderPickerGateway(),
    listProjectBranches: new ListProjectBranchesUseCase(workspaceRepo, new GitCliBranchAdapter(systemGit)),
    listProjectRepositories: new ListProjectRepositoriesUseCase(
      workspaceRepo,
      new FsRepositoryDiscoveryAdapter(systemGit)
    ),
    setProjectMainBranches: new SetProjectMainBranchesUseCase(workspaceRepo),
    setProjectRepositorySettings: new SetProjectRepositorySettingsUseCase(workspaceRepo),
    setProjectSharedPaths: new SetProjectSharedPathsUseCase(workspaceRepo),
    reorderWorkspaces: new ReorderWorkspacesUseCase(workspaceRepo),
    setWorkspaceColor: new SetWorkspaceColorUseCase(workspaceRepo),
    setWorkspaceReminders: new SetWorkspaceRemindersUseCase(workspaceRepo),
    projectTabs
  });
}
