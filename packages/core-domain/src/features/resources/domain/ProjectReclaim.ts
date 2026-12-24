import { classifyContainer, type LinkContext } from './ContainerLinking';
import { relativeLabel } from '../../../shared';
import { dockerAction, type ReclaimItem, type ReclaimWorktree, sumSizes } from './ReclaimItem';
import { type ContainerInfo, type VolumeInfo } from './ResourcePorts';

export interface ProjectReclaimInput {
  readonly containers: ReadonlyArray<ContainerInfo>;
  /** Só os volumes do projeto. */
  readonly volumes: ReadonlyArray<VolumeInfo>;
  readonly worktrees: ReadonlyArray<ReclaimWorktree>;
  readonly context: LinkContext;
}

const running = (container: ContainerInfo) => container.state === 'running';
const names = (containers: ReadonlyArray<ContainerInfo>) => containers.map((item) => item.name);

function mountersOf(volume: VolumeInfo, input: ProjectReclaimInput): ContainerInfo[] {
  return input.containers.filter((item) => item.volumes.includes(volume.name));
}

function tabTitleOf(label: string | null, context: LinkContext): string | undefined {
  const env = context.environments.find((item) => relativeLabel(item.directory, context.projectRoot) === label);
  return env ? context.tabTitles?.get(env.directory)?.[0] : undefined;
}

/** De onde é o volume, pelo primeiro container que o monta ("raiz", "aba X", "worktrees/y (sumiu)"). */
function volumeOwner(volume: VolumeInfo, input: ProjectReclaimInput): string {
  const first = mountersOf(volume, input)[0];
  if (!first) {
    return volume.composeProject ?? volume.name;
  }
  const { kind, label } = classifyContainer(first, input.context);
  if (kind === 'root') {
    return 'raiz';
  }
  return kind === 'removed' ? `${label ?? ''} (sumiu)` : (tabTitleOf(label, input.context) ?? label ?? volume.name);
}

function volumeItem(volume: VolumeInfo, input: ProjectReclaimInput): ReclaimItem {
  const mounters = mountersOf(volume, input);
  const kinds = new Set(mounters.map((item) => classifyContainer(item, input.context).kind));
  const base = { id: `volume:${volume.name}`, scope: 'project' as const, title: volume.name, sizeBytes: volume.sizeBytes };
  const removal = dockerAction({ containers: names(mounters), volumes: [volume.name] });
  if (mounters.length === 0) {
    return { ...base, tag: 'safe', detail: 'Volume sem nenhum container', action: removal };
  }
  if (kinds.size === 1 && kinds.has('removed')) {
    const blocked = mounters.some(running);
    return { ...base, tag: 'safe', detail: `Volume de worktree que sumiu${blocked ? '; desligue o container antes' : ''}`, action: blocked ? null : removal };
  }
  if (kinds.size === 1 && kinds.has('environment') && !mounters.some(running)) {
    return { ...base, tag: 'check', detail: `Volume de worktree parada · ${volumeOwner(volume, input)}`, action: removal };
  }
  return { ...base, tag: 'in-use', detail: `Volume · ${volumeOwner(volume, input)}`, action: null };
}

/** Fica o volume ligado; senão o da raiz; senão o maior. */
function keeperOf(volumes: ReadonlyArray<VolumeInfo>, input: ProjectReclaimInput): VolumeInfo {
  const score = (volume: VolumeInfo) => {
    const mounters = mountersOf(volume, input);
    const root = mounters.some((item) => classifyContainer(item, input.context).kind === 'root');
    return (mounters.some(running) ? 2 : 0) + (root ? 1 : 0);
  };
  return [...volumes].sort((left, right) => score(right) - score(left) || (right.sizeBytes ?? 0) - (left.sizeBytes ?? 0))[0] as VolumeInfo;
}

/** "pgdata ×3, 2,1 GB (aba-3, aba-4, raiz)": o mesmo volume do compose repetido em várias worktrees. */
function duplicateItem(key: string, volumes: ReadonlyArray<VolumeInfo>, input: ProjectReclaimInput): ReclaimItem {
  const keep = keeperOf(volumes, input);
  const others = volumes.filter((volume) => volume !== keep);
  const removable = others.filter((volume) => !mountersOf(volume, input).some(running));
  const owners = volumes.map((volume) => volumeOwner(volume, input));
  const blocked = others.length - removable.length;
  return {
    id: `duplicate:${key}`,
    scope: 'project',
    tag: 'check',
    title: `${key} ×${volumes.length}`,
    detail: `${owners.join(', ')} · manter só o de ${volumeOwner(keep, input)}${blocked > 0 ? `; ${blocked} ainda ligado(s)` : ''}`,
    sizeBytes: sumSizes(volumes.map((volume) => volume.sizeBytes)),
    action:
      removable.length === 0
        ? null
        : dockerAction({ containers: names(removable.flatMap((volume) => mountersOf(volume, input))), volumes: removable.map((volume) => volume.name) })
  };
}

function duplicateGroups(volumes: ReadonlyArray<VolumeInfo>): Map<string, VolumeInfo[]> {
  const groups = new Map<string, VolumeInfo[]>();
  for (const volume of volumes.filter((item) => item.composeVolume)) {
    groups.set(volume.composeVolume ?? '', [...(groups.get(volume.composeVolume ?? '') ?? []), volume]);
  }
  return new Map([...groups].filter(([, items]) => new Set(items.map((item) => item.composeProject)).size > 1));
}

function removedContainerItems(input: ProjectReclaimInput): ReclaimItem[] {
  const groups = new Map<string, ContainerInfo[]>();
  for (const container of input.containers) {
    const { kind, label } = classifyContainer(container, input.context);
    if (kind === 'removed') {
      groups.set(label ?? '', [...(groups.get(label ?? '') ?? []), container]);
    }
  }
  return [...groups].map(([label, containers]) => {
    const stopped = containers.filter((item) => !running(item));
    const blocked = containers.length - stopped.length;
    return {
      id: `removed:${label}`,
      scope: 'project',
      tag: 'safe',
      title: `Containers de worktree que sumiu · ${label}`,
      detail: `${names(containers).join(', ')}${blocked > 0 ? `; desligue ${blocked} antes` : ''}`,
      sizeBytes: sumSizes(containers.map((item) => item.sizeBytes)),
      action: stopped.length > 0 ? dockerAction({ containers: names(stopped) }) : null
    };
  });
}

function worktreeItem(worktree: ReclaimWorktree): ReclaimItem {
  const base = { id: `worktree:${worktree.directory}`, scope: 'project' as const, title: worktree.isRoot ? 'Raiz do projeto' : worktree.label, sizeBytes: worktree.diskBytes };
  if (!worktree.isRoot && worktree.tabTitles.length === 0 && !worktree.dirty) {
    return { ...base, tag: 'check', detail: 'Worktree sem aba e sem mudança', action: { kind: 'worktree', directory: worktree.directory } };
  }
  const why = worktree.tabTitles.length > 0 ? `aba ${worktree.tabTitles.join(', ')}` : 'com alterações';
  return { ...base, tag: 'in-use', detail: worktree.isRoot ? 'Pasta vinculada' : `Worktree · ${why}`, action: null };
}

/** O que dá para liberar no projeto da aba: containers e volumes de worktree que sumiu ou parada, duplicados e worktrees. */
export function projectReclaimItems(input: ProjectReclaimInput): ReclaimItem[] {
  const duplicates = duplicateGroups(input.volumes);
  const grouped = new Set([...duplicates.values()].flat().map((volume) => volume.name));
  return [
    ...removedContainerItems(input),
    ...input.volumes.filter((volume) => !grouped.has(volume.name)).map((volume) => volumeItem(volume, input)),
    ...[...duplicates].map(([key, volumes]) => duplicateItem(key, volumes, input)),
    ...input.worktrees.map(worktreeItem)
  ];
}
