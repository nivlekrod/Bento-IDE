import { type TaskTab, type TaskTabRepository } from '../../task-tabs';
import { buildDockerResources, type LinkContext, withHostPaths } from '../domain/ContainerLinking';
import { isInsideDirectory, relativeLabel, sameDirectory } from '../../../shared';
import { buildReclaimItems } from '../domain/ReclaimableSpace';
import {
  type DirectoryExists,
  type DiskUsageGateway,
  type DockerGateway,
  type DockerSnapshot,
  type EnvironmentInfo,
  type EnvironmentInventoryGateway,
  type ResourcesReadingStore,
  type TabMemory,
  type TabMemoryGateway,
  type TabMemoryParts
} from '../domain/ResourcePorts';
import { type ProjectResourcesDto, type WorktreeResourceDto } from './ResourcesDto';

export interface ProjectResourcesDeps {
  readonly tabs: TaskTabRepository;
  readonly inventory: EnvironmentInventoryGateway;
  readonly disk: DiskUsageGateway;
  readonly memory: TabMemoryGateway;
  readonly docker: DockerGateway;
  readonly directoryExists: DirectoryExists;
  /** Última leitura da tela por projeto: abrir mostra ela na hora. */
  readonly readings?: ResourcesReadingStore<ProjectResourcesDto>;
  readonly now?: () => Date;
}

export interface ReadOptions {
  /** Tela aberta: mede o disco (`du`), lê o `docker stats` e guarda a leitura. A ferramenta da IA não. */
  readonly measureDisk: boolean;
  /** Antes de uma ação: nada de cache (estado e tamanhos lidos na hora). */
  readonly fresh?: boolean;
}

/** A raiz não conta o que é de outro ambiente dentro dela (ex.: `<raiz>/worktrees/<ambiente>`). */
function diskRequests(environments: ReadonlyArray<EnvironmentInfo>) {
  return environments.map((env) => ({
    directory: env.directory,
    exclude: environments
      .filter((other) => other !== env && isInsideDirectory(other.directory, env.directory))
      .map((other) => other.directory)
  }));
}

function sumOrNull(values: ReadonlyArray<number | null>): number | null {
  return values.some((value) => value === null) ? null : values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

/** Pastas de origem dos containers que sumiram do disco (worktree apagada com o compose ainda de pé). */
async function missingDirectories(snapshot: DockerSnapshot, exists: DirectoryExists): Promise<Set<string>> {
  if (!snapshot.available) {
    return new Set();
  }
  const dirs = [...new Set(snapshot.containers.flatMap((item) => (item.workingDir ? [item.workingDir] : [])))];
  const checked = await Promise.all(dirs.map(async (dir) => ((await exists(dir)) ? null : dir)));
  return new Set(checked.filter((dir): dir is string => dir !== null));
}

/** Leitura usada pelas ações para conferir que o alvo é do projeto da aba (sem medir disco). */
export type ProjectResourcesReader = Pick<GetProjectResourcesUseCase, 'execute'>;

/**
 * Tela "Recursos" e ferramenta `list_environment_resources`: worktrees do projeto da aba (disco e RAM),
 * os containers ligados a cada uma e o que dá para liberar. Só lê; as ações ficam nos outros use cases.
 */
export class GetProjectResourcesUseCase {
  public constructor(private readonly deps: ProjectResourcesDeps) {}

  public async execute(tabId: string, options: ReadOptions = { measureDisk: true }): Promise<ProjectResourcesDto> {
    const tab = await this.tabOf(tabId);
    const projectTabs = await this.deps.tabs.findByProject(tab.projectId);
    const tabDirectories = projectTabs.flatMap((item) => [item.workspaceDirectory, ...item.checkouts.map((checkout) => checkout.directory)]);
    const inventory = await this.deps.inventory.inventory(tab.workspaceDirectory, tabDirectories);
    const [sizes, memory, dockerSnapshot] = await Promise.all([
      options.measureDisk ? this.deps.disk.sizesOf(diskRequests(inventory.environments)) : new Map<string, number | null>(),
      this.deps.memory.memoryOfTabs(projectTabs.map((item) => ({ tabId: item.id, tabSessionName: item.tmuxSessionName }))),
      this.deps.docker.snapshot({ stats: options.measureDisk, fresh: options.fresh === true })
    ]);
    const snapshot = withHostPaths(dockerSnapshot, inventory.projectRoot);
    const worktrees = inventory.environments.map((env) =>
      toWorktree(env, inventory.projectRoot, projectTabs, { disk: sizes.get(env.directory) ?? null, memory })
    );
    const context: LinkContext = {
      projectRoot: inventory.projectRoot,
      environments: inventory.environments,
      missingDirectories: await missingDirectories(snapshot, this.deps.directoryExists),
      tabTitles: new Map(worktrees.map((item) => [item.directory, item.tabTitles]))
    };
    const docker = buildDockerResources(snapshot, context);
    const reading: ProjectResourcesDto = {
      generatedAt: (this.deps.now ?? (() => new Date()))().toISOString(),
      projectRoot: inventory.projectRoot,
      worktrees,
      diskBytes: sumOrNull(worktrees.map((item) => item.diskBytes)),
      memoryBytes: worktrees.reduce((total, item) => total + item.memoryBytes, 0),
      docker,
      reclaim: buildReclaimItems(snapshot, context, { worktrees, projectVolumes: new Set(docker.volumes.map((volume) => volume.name)) })
    };
    if (options.measureDisk) {
      await this.deps.readings?.save(tab.projectId, reading).catch(() => undefined);
    }
    return reading;
  }

  /** Última leitura guardada do projeto da aba (null se nunca abriu): a tela mostra na hora e atualiza por trás. */
  public async lastReading(tabId: string): Promise<ProjectResourcesDto | null> {
    const tab = await this.tabOf(tabId);
    return (await this.deps.readings?.load(tab.projectId).catch(() => null)) ?? null;
  }

  private async tabOf(tabId: string): Promise<TaskTab> {
    const tab = await this.deps.tabs.findById(tabId);
    if (!tab) {
      throw new Error('Aba não encontrada.');
    }
    return tab;
  }
}

function sumParts(memories: ReadonlyArray<TabMemory | undefined>): TabMemoryParts {
  const sum = (key: keyof TabMemoryParts) => memories.reduce((total, memory) => total + (memory?.[key] ?? 0), 0);
  return { claude: sum('claude'), browser: sum('browser'), commandTerminals: sum('commandTerminals'), commandTerminalCount: sum('commandTerminalCount'), terminal: sum('terminal') };
}

function toWorktree(
  env: EnvironmentInfo,
  projectRoot: string,
  projectTabs: ReadonlyArray<TaskTab>,
  usage: { readonly disk: number | null; readonly memory: ReadonlyMap<string, TabMemory> }
): WorktreeResourceDto {
  const tabs = projectTabs.filter((item) => sameDirectory(item.workspaceDirectory, env.directory));
  // Worktree gravada numa aba (`create_worktree`): tem dona, então a tela não a oferece para apagar.
  const owners = projectTabs.filter((item) => tabs.includes(item) || (!env.isRoot && item.checkouts.some((checkout) => isInsideDirectory(checkout.directory, env.directory))));
  return {
    directory: env.directory,
    label: relativeLabel(env.directory, projectRoot),
    isRoot: env.isRoot,
    branchName: env.branchName,
    tabTitles: owners.map((item) => item.title.value),
    dirty: env.dirty,
    diskBytes: usage.disk,
    memoryBytes: tabs.reduce((total, item) => total + (usage.memory.get(item.id)?.total ?? 0), 0),
    memoryParts: sumParts(tabs.map((item) => usage.memory.get(item.id)))
  };
}
