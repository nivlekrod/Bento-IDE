import { describe, expect, it } from 'vitest';
import { TaskTab } from '../../task-tabs/domain/TaskTab';
import { TaskTabTitle } from '../../task-tabs/domain/TaskTabTitle';
import { type DiskUsageRequest, type ResourcesReadingStore, type SnapshotOptions, type TabProcesses } from '../domain/ResourcePorts';
import { GetProjectResourcesUseCase } from './GetProjectResourcesUseCase';
import { type ProjectResourcesDto } from './ResourcesDto';

function tab(id: string, index: number, directory: string): TaskTab {
  const title = TaskTabTitle.create(`Aba ${index}`);
  if (!title.ok) {
    throw new Error('título inválido no teste');
  }
  return TaskTab.create({
    id,
    workspaceId: 'w1',
    projectId: 'p1',
    title: title.value,
    index,
    workspaceDirectory: directory,
    branchName: null,
    isRootTab: index === 1,
    tmuxSessionName: `bento_p_${index}`,
    portOffset: index
  });
}

const tabs = [tab('t1', 1, '/p'), tab('t2', 2, '/p/worktrees/fl-1/')];
const repo = {
  findAll: async () => tabs,
  findByProject: async () => tabs,
  findById: async (id: string) => tabs.find((item) => item.id === id) ?? null,
  save: async () => undefined,
  saveMany: async () => undefined,
  delete: async () => undefined
};

interface Extras {
  readonly pending?: boolean;
  readonly snapshots?: SnapshotOptions[];
  readonly readings?: ResourcesReadingStore<ProjectResourcesDto>;
  readonly tabRepo?: typeof repo;
}

function useCase(diskCalls: DiskUsageRequest[][], memoryCalls: TabProcesses[][], extras: Extras = {}) {
  const pending = extras.pending === true;
  return new GetProjectResourcesUseCase({
    ...(extras.readings ? { readings: extras.readings } : {}),
    tabs: extras.tabRepo ?? repo,
    inventory: {
      inventory: async () => ({
        projectRoot: '/p',
        environments: [
          { directory: '/p', branchName: 'main', dirty: false, isRoot: true },
          { directory: '/p/worktrees/fl-1', branchName: 'bento/fl-1', dirty: true, isRoot: false },
          { directory: '/p/worktrees/fl-2', branchName: 'bento/fl-2', dirty: false, isRoot: false }
        ]
      })
    },
    disk: {
      sizesOf: async (requests) => {
        diskCalls.push([...requests]);
        return new Map(requests.map((request, at) => [request.directory, pending && at === 2 ? null : (at + 1) * 1000]));
      }
    },
    memory: {
      memoryOfTabs: async (items) => {
        memoryCalls.push([...items]);
        const parts = (total: number) => ({ claude: total - 50, browser: 0, commandTerminals: 50, commandTerminalCount: 3, terminal: 0, total });
        return new Map([['t1', parts(300)], ['t2', parts(200)]]);
      }
    },
    docker: {
      snapshot: async (options) => {
        extras.snapshots?.push(options ?? {});
        return { available: false };
      }
    },
    directoryExists: async () => true,
    now: () => new Date('2026-12-14T00:00:00Z')
  });
}

describe('GetProjectResourcesUseCase', () => {
  it('junta worktree, aba, disco e RAM; a raiz não conta as worktrees de dentro dela', async () => {
    const diskCalls: DiskUsageRequest[][] = [];
    const memoryCalls: TabProcesses[][] = [];
    const result = await useCase(diskCalls, memoryCalls).execute('t2');

    expect(result.worktrees.map((item) => [item.label, item.tabTitles, item.dirty, item.diskBytes, item.memoryBytes])).toEqual([
      ['.', ['Aba 1'], false, 1000, 300],
      ['worktrees/fl-1', ['Aba 2'], true, 2000, 200],
      ['worktrees/fl-2', [], false, 3000, 0]
    ]);
    expect(result.diskBytes).toBe(6000);
    expect(result.memoryBytes).toBe(500);
    expect(result.docker.available).toBe(false);
    expect(diskCalls[0]?.[0]?.exclude).toEqual(['/p/worktrees/fl-1', '/p/worktrees/fl-2']);
    expect(memoryCalls[0]?.[0]?.tabSessionName).toBe('bento_p_1');
    expect(result.worktrees[0]?.memoryParts).toEqual({ claude: 250, browser: 0, commandTerminals: 50, commandTerminalCount: 3, terminal: 0 });
    expect(result.worktrees[2]?.memoryParts?.commandTerminalCount).toBe(0);
  });

  it('worktree gravada numa aba (create_worktree) tem dona: a tela não a oferece para apagar', async () => {
    const root = tab('t1', 1, '/p');
    root.addCheckouts([{ repositoryPath: '.', directory: '/p/worktrees/fl-2', branchName: 'feat/fl-2', baseBranch: 'main' }]);
    const own = [root, tabs[1] as TaskTab];
    const ownRepo = { ...repo, findByProject: async () => own, findById: async (id: string) => own.find((item) => item.id === id) ?? null };
    const result = await useCase([], [], { tabRepo: ownRepo }).execute('t1');
    expect(result.worktrees.map((item) => [item.label, item.tabTitles, item.memoryBytes])).toEqual([
      ['.', ['Aba 1'], 300],
      ['worktrees/fl-1', ['Aba 2'], 200],
      ['worktrees/fl-2', ['Aba 1'], 0]
    ]);
  });

  it('no Windows a worktree tem dona mesmo com a pasta escrita de outro jeito', async () => {
    const root = tab('t1', 1, 'C:\\p');
    root.addCheckouts([{ repositoryPath: 'api', directory: 'c:/P/worktrees/fl-2/api', branchName: 'feat/fl-2', baseBranch: 'main' }]);
    const environments = [
      { directory: 'C:\\p', branchName: 'main', dirty: false, isRoot: true },
      { directory: 'C:\\p\\worktrees\\FL-2', branchName: 'bento/fl-2', dirty: false, isRoot: false }
    ];
    const reader = new GetProjectResourcesUseCase({
      tabs: { ...repo, findByProject: async () => [root], findById: async () => root },
      inventory: { inventory: async () => ({ projectRoot: 'C:\\p', environments }) },
      disk: { sizesOf: async () => new Map() },
      memory: { memoryOfTabs: async () => new Map() },
      docker: { snapshot: async () => ({ available: false }) },
      directoryExists: async () => true,
      now: () => new Date('2026-12-14T00:00:00Z')
    });
    const result = await reader.execute('t1');
    expect(result.worktrees.map((item) => [item.label, item.tabTitles])).toEqual([['.', ['Aba 1']], ['worktrees/FL-2', ['Aba 1']]]);
  });

  it('disco ainda sendo medido deixa o total em aberto', async () => {
    const result = await useCase([], [], { pending: true }).execute('t1');
    expect(result.diskBytes).toBeNull();
  });

  it('sem medir disco (ferramenta da IA) não chama o du', async () => {
    const diskCalls: DiskUsageRequest[][] = [];
    const result = await useCase(diskCalls, []).execute('t1', { measureDisk: false });
    expect(diskCalls).toEqual([]);
    expect(result.diskBytes).toBeNull();
  });

  it('aba desconhecida é erro', async () => {
    await expect(useCase([], []).execute('nada')).rejects.toThrow('Aba não encontrada.');
  });

  it('tela aberta guarda a leitura do projeto e lê o docker stats; a IA e as ações não', async () => {
    const saved: Array<[string, ProjectResourcesDto]> = [];
    const readings: ResourcesReadingStore<ProjectResourcesDto> = {
      load: async (projectId) => saved.find(([id]) => id === projectId)?.[1] ?? null,
      save: async (projectId, reading) => void saved.push([projectId, reading])
    };
    const snapshots: SnapshotOptions[] = [];
    const subject = useCase([], [], { readings, snapshots });
    expect(await subject.lastReading('t1')).toBeNull();
    await subject.execute('t1', { measureDisk: false, fresh: true });
    expect(saved).toEqual([]);
    const reading = await subject.execute('t1');
    expect(saved.map(([id]) => id)).toEqual(['p1']);
    expect(await subject.lastReading('t2')).toEqual(reading);
    expect(snapshots).toEqual([
      { stats: false, fresh: true },
      { stats: true, fresh: false }
    ]);
  });

  it('o que dá para liberar inclui a worktree sem aba e sem mudança, como "Confira"', async () => {
    const result = await useCase([], []).execute('t1');
    expect(result.reclaim.find((item) => item.id === 'worktree:/p/worktrees/fl-2')).toMatchObject({ tag: 'check', sizeBytes: 3000 });
    expect(result.reclaim.find((item) => item.id === 'worktree:/p/worktrees/fl-1')?.tag).toBe('in-use');
  });
});
