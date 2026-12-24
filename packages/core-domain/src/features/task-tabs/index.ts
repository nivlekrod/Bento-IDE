export {
  TaskTab,
  type TaskTabSnapshot,
  type TaskTabStatus,
  type TaskTabCheckout,
  type TaskTabRepositoryScope
} from './domain/TaskTab';
export {
  MAX_WORKTREES_PER_CALL,
  type CreateWorktreesRequest,
  type CreatedWorktrees,
  type TabProject,
  type TabProjectLocator,
  type TabWorktreeGateway,
  worktreeFolderName
} from './domain/TabWorktreeGateway';
export { type PreparedTabFolder, type WorktreeWish } from './domain/TabHandoff';
export { MAX_SKIP_FOLDERS, type SkippedFolder } from './domain/SkipFolders';
export type {
  EnvironmentGateway,
  EnvironmentRepositoryChoice,
  ProvisionEnvironmentRequest,
  ProvisionEnvironmentResult
} from './domain/EnvironmentGateway';
export { TaskTabTitle } from './domain/TaskTabTitle';
export {
  LruViewSlotPolicy,
  DEFAULT_MAX_ACTIVE_VIEWS,
  LOW_MEMORY_MAX_ACTIVE_VIEWS,
  TIGHT_MEMORY_MAX_ACTIVE_VIEWS,
  viewLimitForAvailableMemory,
  type LruTouchDecision
} from './domain/LruViewSlotPolicy';
export {
  InvalidTaskTabTitleError,
  TaskTabNotFoundError,
  DirtyWorktreeOnCloseError,
  UnsharedCommitsOnCloseError,
  DirtyTabsBlockRemovalError
} from './domain/TaskTabErrors';
export type {
  WorktreeGateway,
  ExistingWorktree,
  ExistingWorktreeFinder,
  ProvisionWorktreeRequest,
  ProvisionWorktreeResult
} from './domain/WorktreeGateway';
export type {
  TerminalSessionGateway,
  EnsureTerminalSessionRequest,
  ProgramCall,
  SessionCommand
} from './domain/TerminalSessionGateway';
export type { TaskTabRepository } from './domain/TaskTabRepository';
export { baseSessionName, claudeSessionName, COMMAND_SESSION_LIMIT, commandSessionName, commandSessionsOverLimit, isCommandSessionOf, sessionsOfTab } from './domain/TabSessions';

export { ListProjectTabsUseCase } from './application/ListProjectTabsUseCase';
export { PreloadTabViewUseCase, type PreloadTabViewInput } from './application/PreloadTabViewUseCase';
export { ReapOrphanSessionsUseCase } from './application/ReapOrphanSessionsUseCase';
export {
  RestoreAfterRebootUseCase,
  type CommandRerunner,
  type InterruptedCommandStore,
  type RestoreAfterRebootResult,
  type ScreenSnapshotSource
} from './application/RestoreAfterRebootUseCase';
export {
  canAutoRestart,
  canRerun,
  RUNNING_STATUS,
  snapshotSessionsOfTab,
  type RestorableCommand
} from './domain/RestorePolicy';
export { ReapOrphanEnvironmentsUseCase } from './application/ReapOrphanEnvironmentsUseCase';
export {
  UnlinkSharedPathsUseCase,
  type UnlinkSharedPathsInput,
  type UnlinkSharedPathsOutput
} from './application/UnlinkSharedPathsUseCase';
export { OpenTaskTabUseCase, type OpenTaskTabGateways, type OpenTaskTabInput } from './application/OpenTaskTabUseCase';
export { CreateTabWorktreeUseCase, type CreateTabWorktreeOutput } from './application/CreateTabWorktreeUseCase';
export {
  OpenTabFromSessionUseCase,
  type OpenTabFolderChoice,
  type OpenTabFromSessionInput,
  type OpenTabFromSessionOutput
} from './application/OpenTabFromSessionUseCase';
export {
  SwitchActiveTabUseCase,
  type SwitchActiveTabInput
} from './application/SwitchActiveTabUseCase';
export {
  CloseTaskTabUseCase,
  type CloseTaskTabInput,
  type CloseTaskTabOutput,
  type CloseTaskTabError,
  type CloseTaskTabGateways,
  type TeardownRunner
} from './application/CloseTaskTabUseCase';
export {
  RenameTaskTabUseCase,
  type RenameTaskTabInput,
  type RenameTaskTabError
} from './application/RenameTaskTabUseCase';
export { RenameTaskUseCase, type RenameTaskInput } from './application/RenameTaskUseCase';
export { type BranchRenameGateway, ownTaskBranches, taskBranchName } from './domain/TaskRename';
export {
  toTaskTabDto,
  type TaskTabDto,
  type TabActivationResult
} from './application/TaskTabDto';
export {
  ReleaseProjectTabsUseCase,
  type ReleaseProjectTabsError
} from './application/ReleaseProjectTabsUseCase';
