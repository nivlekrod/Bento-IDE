import { ownerOf, type OwnershipContext } from './ContainerOwnership';
import { isInsideDirectory, isWindowsPath, normalizeDirectory, parentOf, relativeLabel } from '../../../shared';
import { type ContainerInfo, type DockerSnapshot, type EnvironmentInfo, type VolumeInfo } from './ResourcePorts';

export interface ContainerSummary {
  readonly name: string;
  readonly service: string | null;
  readonly image: string;
  readonly state: string;
  readonly health: string | null;
  readonly startedAt: string | null;
  readonly restartCount: number;
  readonly ports: ReadonlyArray<string>;
  readonly cpuPercent: number | null;
  readonly memoryBytes: number | null;
  /** "compartilhado, de pé" ou "código da aba X, porta 3353"; null fora do projeto. */
  readonly owner: string | null;
}

export type ContainerGroupKind = 'environment' | 'root' | 'removed' | 'outside';

export interface ContainerGroup {
  readonly kind: ContainerGroupKind;
  /** Pasta do ambiente (relativa à vinculada) ou a pasta de origem que sumiu; null fora de ambiente. */
  readonly label: string | null;
  readonly containers: ReadonlyArray<ContainerSummary>;
}

export type ResourceAlertKind = 'duplicate-service' | 'removed-worktree' | 'orphan-volume';

export interface ResourceAlert {
  readonly kind: ResourceAlertKind;
  readonly message: string;
}

export interface DockerResources {
  readonly available: boolean;
  readonly groups: ReadonlyArray<ContainerGroup>;
  readonly volumes: ReadonlyArray<ProjectVolume>;
  readonly images: ReadonlyArray<{ readonly reference: string; readonly sizeBytes: number | null }>;
  readonly alerts: ReadonlyArray<ResourceAlert>;
}

export interface ProjectVolume {
  readonly name: string;
  readonly sizeBytes: number | null;
  readonly inUse: boolean;
  /** Montado por um container ligado: não pode ser apagado (desligar antes). */
  readonly inUseByRunning: boolean;
}

export interface LinkContext extends OwnershipContext {
  /** Pastas de origem (working_dir) que não existem mais no disco. */
  readonly missingDirectories: ReadonlySet<string>;
}

/** Como o Docker Desktop, o WSL e o compose antigo chamam a unidade `C:` por dentro da máquina virtual. */
const DRIVE_INSIDE = /^(?:\/run\/desktop\/mnt\/host|\/host_mnt|\/mnt|\/)?\/([a-z])(?=\/|$)/i;

/** Pasta de um container como a pessoa a vê. Só muda em projeto do Windows: no Linux, `/mnt/c` é uma pasta comum. */
export function hostPathOf(source: string, projectRoot: string): string {
  if (!isWindowsPath(projectRoot)) {
    return source;
  }
  const drive = DRIVE_INSIDE.exec(source);
  const path = drive ? `${drive[1]}:/${source.slice(drive[0].length)}` : source;
  return isWindowsPath(path) ? normalizeDirectory(path) : source;
}

/** A leitura do Docker com as pastas de cada container como a pessoa as vê. */
export function withHostPaths(snapshot: DockerSnapshot, projectRoot: string): DockerSnapshot {
  if (!snapshot.available) {
    return snapshot;
  }
  const containers = snapshot.containers.map((item) => ({
    ...item,
    workingDir: item.workingDir && hostPathOf(item.workingDir, projectRoot),
    ...(item.bindSources ? { bindSources: item.bindSources.map((source) => hostPathOf(source, projectRoot)) } : {})
  }));
  return { ...snapshot, containers };
}

const GROUP_ORDER: Record<ContainerGroupKind, number> = { environment: 0, root: 1, removed: 2, outside: 3 };

/** Pastas onde moram worktrees do projeto fora da pasta vinculada (ex.: `~/.local/share/bento/worktrees/<projeto>`). */
function worktreeParents(context: LinkContext): string[] {
  return context.environments
    .filter((env) => !env.isRoot && !isInsideDirectory(env.directory, context.projectRoot))
    .map((env) => parentOf(env.directory));
}

function environmentOf(workingDir: string, context: LinkContext): EnvironmentInfo | null {
  const matches = context.environments.filter((env) => !env.isRoot && isInsideDirectory(workingDir, env.directory));
  return matches.sort((left, right) => right.directory.length - left.directory.length)[0] ?? null;
}

/** Em que grupo entra o container: ambiente de onde subiu, raiz, worktree que sumiu ou fora de ambiente. */
export function classifyContainer(container: ContainerInfo, context: LinkContext): { kind: ContainerGroupKind; label: string | null } {
  const dir = container.workingDir;
  if (!dir) {
    return { kind: 'outside', label: null };
  }
  const environment = environmentOf(dir, context);
  if (environment) {
    return { kind: 'environment', label: relativeLabel(environment.directory, context.projectRoot) };
  }
  const missing = context.missingDirectories.has(dir);
  const fromProject = isInsideDirectory(dir, context.projectRoot);
  if (missing && (fromProject || worktreeParents(context).some((parent) => isInsideDirectory(dir, parent)))) {
    return { kind: 'removed', label: relativeLabel(dir, context.projectRoot) };
  }
  return fromProject ? { kind: 'root', label: '.' } : { kind: 'outside', label: null };
}

function summarize(container: ContainerInfo, owner: string | null): ContainerSummary {
  const { name, service, image, state, health, startedAt, restartCount, ports, cpuPercent, memoryBytes } = container;
  return { name, service, image, state, health, startedAt, restartCount, ports, cpuPercent, memoryBytes, owner };
}

function groupContainers(containers: ReadonlyArray<ContainerInfo>, context: LinkContext): ContainerGroup[] {
  const groups = new Map<string, { kind: ContainerGroupKind; label: string | null; containers: ContainerInfo[] }>();
  for (const container of containers) {
    const { kind, label } = classifyContainer(container, context);
    // Fora de ambiente só interessa o que está rodando (porta ocupada, memória).
    if (kind === 'outside' && container.state !== 'running') {
      continue;
    }
    const key = `${kind}:${label ?? ''}`;
    const group = groups.get(key) ?? { kind, label, containers: [] };
    group.containers.push(container);
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((left, right) => GROUP_ORDER[left.kind] - GROUP_ORDER[right.kind] || String(left.label).localeCompare(String(right.label)))
    .map((group) => ({
      kind: group.kind,
      label: group.label,
      containers: group.containers.map((item) => summarize(item, group.kind === 'outside' ? null : ownerOf(item, context)))
    }));
}

function duplicateAlerts(groups: ReadonlyArray<ContainerGroup>): ResourceAlert[] {
  const where = new Map<string, Set<string>>();
  for (const group of groups.filter((item) => item.kind !== 'outside')) {
    for (const container of group.containers.filter((item) => item.state === 'running' && item.service)) {
      where.set(container.service ?? '', (where.get(container.service ?? '') ?? new Set()).add(group.label ?? ''));
    }
  }
  return [...where.entries()]
    .filter(([, labels]) => labels.size > 1)
    .map(([service, labels]) => ({
      kind: 'duplicate-service' as const,
      message: `Serviço "${service}" rodando em ${labels.size} ambientes: ${[...labels].sort().join(', ')}`
    }));
}

function removedAlerts(groups: ReadonlyArray<ContainerGroup>): ResourceAlert[] {
  return groups
    .filter((group) => group.kind === 'removed')
    .map((group) => ({
      kind: 'removed-worktree' as const,
      message: `${group.containers.length} container(s) de uma worktree que não existe mais: ${group.label ?? ''}`
    }));
}

/** Volumes do projeto: os dos containers do projeto e os dos mesmos projetos do compose. */
function projectVolumes(volumes: ReadonlyArray<VolumeInfo>, containers: ReadonlyArray<ContainerInfo>): VolumeInfo[] {
  const composeProjects = new Set(containers.flatMap((item) => (item.composeProject ? [item.composeProject] : [])));
  const used = new Set(containers.flatMap((item) => item.volumes));
  return volumes.filter((volume) => used.has(volume.name) || (volume.composeProject !== null && composeProjects.has(volume.composeProject)));
}

/** Containers, volumes e imagens do projeto, agrupados por ambiente, com os alertas. */
export function buildDockerResources(snapshot: DockerSnapshot, context: LinkContext): DockerResources {
  if (!snapshot.available) {
    return { available: false, groups: [], volumes: [], images: [], alerts: [] };
  }
  const groups = groupContainers(snapshot.containers, context);
  const ofProject = snapshot.containers.filter((item) => classifyContainer(item, context).kind !== 'outside');
  const volumes = projectVolumes(snapshot.volumes, ofProject);
  const imageRefs = new Set(ofProject.map((item) => item.image));
  const mountedByRunning = new Set(snapshot.containers.filter((item) => item.state === 'running').flatMap((item) => item.volumes));
  const orphans = volumes
    .filter((volume) => !volume.inUse)
    .map((volume) => ({ kind: 'orphan-volume' as const, message: `Volume órfão (nenhum container usa): ${volume.name}` }));
  return {
    available: true,
    groups,
    volumes: volumes.map(({ name, sizeBytes, inUse }) => ({ name, sizeBytes, inUse, inUseByRunning: mountedByRunning.has(name) })),
    images: snapshot.images.filter((image) => imageRefs.has(image.reference)),
    alerts: [...duplicateAlerts(groups), ...removedAlerts(groups), ...orphans]
  };
}

/** Container do projeto (fora de ambiente não conta) pelo nome; null se não for deste projeto. */
export function projectContainer(resources: DockerResources, name: string): ContainerSummary | null {
  const own = resources.groups.filter((group) => group.kind !== 'outside').flatMap((group) => group.containers);
  return own.find((container) => container.name === name) ?? null;
}
