import fs from 'node:fs/promises';
import {
  GetProjectResourcesUseCase,
  ReclaimSpaceUseCase,
  RemoveVolumeUseCase,
  RemoveWorktreeUseCase,
  ToggleContainerUseCase,
  WatchDockerChangesUseCase,
  type TaskTabRepository
} from '@bento/core-domain';
import {
  DockerCliResourcesAdapter,
  FolderDiskUsageAdapter,
  GitWorktreeInventoryAdapter,
  GitWorktreeRemovalAdapter,
  JsonFileResourcesReadingRepository,
  ResourcesIpcController,
  TabMemoryAdapter
} from '../features/resources';
import { DockerComposeCliAdapter, WorktreeComposeEnvAdapter } from '../features/worktree-compose';
import { resolveEnvOrConfigFile } from './bentoPaths';
import { systemGit, systemSharedFiles, systemWorktreeRemover } from './systemGit';
import { systemFolderMeasure, systemProcessMemory, systemSessions } from './systemSessions';

export interface ResourcesWiringDeps {
  readonly taskTabRepo: TaskTabRepository;
  readonly browserProfileRoot: string;
}

/** Tela "Recursos" (leitura e ações), ferramenta `list_environment_resources` (só a leitura) e o compose da aba em worktree (R69). */
export function buildResources(deps: ResourcesWiringDeps): {
  readonly useCase: GetProjectResourcesUseCase;
  readonly ipc: ResourcesIpcController;
  readonly worktreeCompose: WorktreeComposeEnvAdapter;
} {
  const docker = new DockerCliResourcesAdapter();
  const useCase = new GetProjectResourcesUseCase({
    tabs: deps.taskTabRepo,
    inventory: new GitWorktreeInventoryAdapter(systemGit),
    disk: new FolderDiskUsageAdapter(systemFolderMeasure),
    memory: new TabMemoryAdapter({ processes: systemProcessMemory, sessionPids: systemSessions.processIds, browserProfileRoot: deps.browserProfileRoot }),
    docker,
    readings: new JsonFileResourcesReadingRepository(resolveEnvOrConfigFile('BENTO_RESOURCES_READINGS_DIR', 'resources-readings')),
    directoryExists: async (directory) => (await fs.stat(directory).catch(() => null))?.isDirectory() ?? false
  });
  const removal = new GitWorktreeRemovalAdapter(systemGit, systemWorktreeRemover, systemSharedFiles);
  const ipc = new ResourcesIpcController({
    get: useCase,
    toggleContainer: new ToggleContainerUseCase(useCase, docker),
    removeVolume: new RemoveVolumeUseCase(useCase, docker),
    removeWorktree: new RemoveWorktreeUseCase(useCase, removal),
    reclaim: new ReclaimSpaceUseCase(useCase, docker, removal),
    watchChanges: new WatchDockerChangesUseCase(docker)
  });
  const worktreeCompose = new WorktreeComposeEnvAdapter(new DockerComposeCliAdapter(), resolveEnvOrConfigFile('BENTO_COMPOSE_OVERRIDES_DIR', 'compose-overrides'));
  return { useCase, ipc, worktreeCompose };
}
