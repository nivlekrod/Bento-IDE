export { Workspace, type StoredWorkspaceSnapshot, type WorkspaceSnapshot } from './domain/Workspace';
export {
  Project,
  type ProjectSnapshot,
  type RepositorySettings,
  type RepositorySettingsMap,
  DEFAULT_REPOSITORY_SETTINGS
} from './domain/Project';
export { WorkspaceName } from './domain/WorkspaceName';
export { ProjectPath } from './domain/ProjectPath';
export {
  InvalidWorkspaceNameError,
  InvalidProjectPathError,
  DuplicateWorkspaceNameError,
  DuplicateProjectPathError,
  WorkspaceNotFoundError,
  ProjectNotFoundError,
  InvalidWorkspaceOrderError,
  InvalidReminderError,
  ReminderNotFoundError,
  ReminderLimitError
} from './domain/WorkspaceErrors';
export { WORKSPACE_COLORS, type WorkspaceColor, isWorkspaceColor } from './domain/WorkspaceColor';
export { ReorderWorkspacesUseCase, SetWorkspaceColorUseCase } from './application/OrganizeWorkspacesUseCases';
export {
  MAX_REMINDER_TEXT,
  MAX_REMINDER_TITLE,
  MAX_REMINDERS,
  REMINDER_ID,
  addReminder,
  updateReminder,
  type ReminderOrigin,
  type ReminderPatch,
  type StoredReminder,
  type WorkspaceReminder
} from './domain/WorkspaceReminder';
export type { WorkspaceRepository } from './domain/WorkspaceRepository';
export type { FolderPickerGateway, PickFolderOptions } from './domain/FolderPickerGateway';
export type { BranchInfo, GitBranchGateway } from './domain/GitBranchGateway';
export {
  ListProjectBranchesUseCase,
  type ListProjectBranchesInput,
  type ListProjectBranchesError,
  type ProjectBranchesDto
} from './application/ListProjectBranchesUseCase';
export type {
  DiscoveredRepository,
  RepositoryDiscovery,
  RepositoryDiscoveryGateway
} from './domain/RepositoryDiscoveryGateway';
export {
  ListProjectRepositoriesUseCase,
  type ListProjectRepositoriesInput,
  type ListProjectRepositoriesError
} from './application/ListProjectRepositoriesUseCase';
export {
  SetProjectMainBranchesUseCase,
  type SetProjectMainBranchesInput,
  type SetProjectMainBranchesError
} from './application/SetProjectMainBranchesUseCase';

export {
  CreateWorkspaceUseCase,
  type CreateWorkspaceInput,
  type CreateWorkspaceError
} from './application/CreateWorkspaceUseCase';
export { ListWorkspacesUseCase } from './application/ListWorkspacesUseCase';
export {
  AttachProjectFolderUseCase,
  type AttachProjectFolderInput,
  type AttachProjectFolderError
} from './application/AttachProjectFolderUseCase';
export {
  RemoveProjectFromWorkspaceUseCase,
  type RemoveProjectFromWorkspaceInput,
  type RemoveProjectFromWorkspaceError
} from './application/RemoveProjectFromWorkspaceUseCase';
export {
  DeleteWorkspaceUseCase,
  type DeleteWorkspaceInput
} from './application/DeleteWorkspaceUseCase';
export {
  toWorkspaceDto,
  type WorkspaceDto,
  type ProjectDto
} from './application/WorkspaceDto';
export {
  SetProjectSharedPathsUseCase,
  type SetProjectSharedPathsInput,
  type SetProjectSharedPathsError
} from './application/SetProjectSharedPathsUseCase';
export {
  SetProjectRepositorySettingsUseCase,
  type SetProjectRepositorySettingsInput,
  type SetProjectRepositorySettingsError
} from './application/SetProjectRepositorySettingsUseCase';
