import { describe, expect, it } from 'vitest';
import { buildDockerResources, classifyContainer, hostPathOf, type LinkContext, projectContainer, withHostPaths } from './ContainerLinking';
import { relativeLabel } from '../../../shared';
import { type ContainerInfo } from './ResourcePorts';

const ROOT = '/p/falcon';
const context: LinkContext = {
  projectRoot: ROOT,
  environments: [
    { directory: ROOT, branchName: 'main', dirty: false, isRoot: true },
    { directory: `${ROOT}/worktrees/fl-1`, branchName: 'bento/fl-1', dirty: true, isRoot: false },
    { directory: '/data/bento/worktrees/falcon/fl-2', branchName: 'bento/fl-2', dirty: false, isRoot: false }
  ],
  missingDirectories: new Set([`${ROOT}/worktrees/velha/backend`, '/data/bento/worktrees/falcon/fl-9'])
};

function container(name: string, workingDir: string | null, extra: Partial<ContainerInfo> = {}): ContainerInfo {
  return {
    name,
    image: 'api:dev',
    state: 'running',
    health: null,
    startedAt: null,
    restartCount: 0,
    ports: [],
    composeProject: 'falcon',
    service: 'api',
    workingDir,
    volumes: [],
    cpuPercent: null,
    memoryBytes: null,
    ...extra
  };
}

describe('classifyContainer', () => {
  it('liga o container à worktree de onde subiu, mesmo num repositório dentro do ambiente', () => {
    expect(classifyContainer(container('a', `${ROOT}/worktrees/fl-1/backend`), context)).toEqual({ kind: 'environment', label: 'worktrees/fl-1' });
    expect(classifyContainer(container('b', '/data/bento/worktrees/falcon/fl-2'), context)).toEqual({
      kind: 'environment',
      label: '/data/bento/worktrees/falcon/fl-2'
    });
  });

  it('separa raiz, worktree que sumiu e fora de ambiente', () => {
    expect(classifyContainer(container('r', `${ROOT}/backend`), context)).toEqual({ kind: 'root', label: '.' });
    expect(classifyContainer(container('x', `${ROOT}/worktrees/velha/backend`), context).kind).toBe('removed');
    expect(classifyContainer(container('y', '/data/bento/worktrees/falcon/fl-9'), context).kind).toBe('removed');
    expect(classifyContainer(container('z', '/outro/projeto'), context)).toEqual({ kind: 'outside', label: null });
    expect(classifyContainer(container('w', null), context).kind).toBe('outside');
  });
});

describe('buildDockerResources', () => {
  it('sem Docker devolve indisponível e nada mais', () => {
    expect(buildDockerResources({ available: false }, context)).toEqual({ available: false, groups: [], volumes: [], images: [], alerts: [] });
  });

  it('agrupa, avisa serviço duplicado, worktree removida e volume órfão, e ignora parado de fora', () => {
    const result = buildDockerResources(
      {
        available: true,
        containers: [
          container('api-root', `${ROOT}/backend`, { volumes: ['falcon_db'] }),
          container('api-fl1', `${ROOT}/worktrees/fl-1/backend`),
          container('api-velha', `${ROOT}/worktrees/velha/backend`, { service: 'worker' }),
          container('outro', '/outro', { state: 'exited' })
        ],
        volumes: [
          { name: 'falcon_db', composeProject: 'falcon', sizeBytes: 10, inUse: true },
          { name: 'falcon_cache', composeProject: 'falcon', sizeBytes: 5, inUse: false },
          { name: 'alheio', composeProject: 'outro', sizeBytes: 1, inUse: false }
        ],
        images: [{ reference: 'api:dev', sizeBytes: 100 }, { reference: 'outra:1', sizeBytes: 1 }]
      },
      context
    );
    expect(result.groups.map((group) => [group.kind, group.label, group.containers.map((item) => item.name)])).toEqual([
      ['environment', 'worktrees/fl-1', ['api-fl1']],
      ['root', '.', ['api-root']],
      ['removed', 'worktrees/velha/backend', ['api-velha']]
    ]);
    expect(result.alerts.map((alert) => alert.kind)).toEqual(['duplicate-service', 'removed-worktree', 'orphan-volume']);
    expect(result.alerts[0]?.message).toContain('., worktrees/fl-1');
    expect(result.volumes.map((volume) => volume.name)).toEqual(['falcon_db', 'falcon_cache']);
    expect(result.images).toEqual([{ reference: 'api:dev', sizeBytes: 100 }]);
  });
});

describe('relativeLabel', () => {
  it('usa "." para a raiz e caminho inteiro fora dela', () => {
    expect(relativeLabel(`${ROOT}/`, ROOT)).toBe('.');
    expect(relativeLabel('/x/y', ROOT)).toBe('/x/y');
  });
});

describe('ações: volume em uso e container do projeto', () => {
  const snapshot = {
    available: true as const,
    containers: [
      container('db', `${ROOT}/worktrees/fl-1`, { volumes: ['dados'] }),
      container('velho', `${ROOT}/worktrees/fl-1`, { state: 'exited', volumes: ['parado'] }),
      container('alheio', '/outro', { volumes: [] })
    ],
    volumes: [
      { name: 'dados', composeProject: 'falcon', sizeBytes: 1, inUse: true },
      { name: 'parado', composeProject: 'falcon', sizeBytes: 1, inUse: true }
    ],
    images: []
  };

  it('marca o volume montado por container ligado', () => {
    const volumes = buildDockerResources(snapshot, context).volumes;
    expect(volumes.map((item) => [item.name, item.inUseByRunning])).toEqual([
      ['dados', true],
      ['parado', false]
    ]);
  });

  it('acha só container do projeto (o de fora não)', () => {
    const resources = buildDockerResources(snapshot, context);
    expect(projectContainer(resources, 'velho')?.state).toBe('exited');
    expect(projectContainer(resources, 'alheio')).toBeNull();
  });
});

describe('caminhos do Docker no Windows', () => {
  const root = 'C:\\Users\\João Lima\\repo';

  it('a pasta vista de dentro do Docker Desktop ou do WSL volta a ser a da pessoa', () => {
    const inside = ['/run/desktop/mnt/host/c/Users/João Lima/repo/api', '/host_mnt/c/Users/João Lima/repo/api', '/mnt/c/Users/João Lima/repo/api', '//c/Users/João Lima/repo/api', '/c/Users/João Lima/repo/api', 'c:/Users/João Lima/repo/api'];
    expect(new Set(inside.map((source) => hostPathOf(source, root)))).toEqual(new Set([`${root}\\api`]));
    expect(hostPathOf('/run/desktop/mnt/host/d', root)).toBe('D:\\');
  });

  it('o que é mesmo do Linux fica como está: volume, socket, WSL e projeto no Linux', () => {
    for (const source of ['/var/run/docker.sock', '/var/lib/docker/volumes/x/_data', '/home/joao/repo', '/mnt/wsl/x', '/cache/x']) {
      expect(hostPathOf(source, root)).toBe(source);
    }
    expect(hostPathOf('/mnt/c/Users/x', '/home/joao/repo')).toBe('/mnt/c/Users/x');
  });

  it('o container que monta o código pela máquina virtual é da aba daquela pasta', () => {
    const wt = `${root}\\worktrees\\fl-1`;
    const onWindows: LinkContext = {
      projectRoot: root,
      environments: [
        { directory: root, branchName: 'main', dirty: false, isRoot: true },
        { directory: wt, branchName: 'x', dirty: false, isRoot: false }
      ],
      missingDirectories: new Set(),
      tabTitles: new Map([[wt, ['Login']]])
    };
    const app = container('api', wt.toLowerCase(), { bindSources: ['/run/desktop/mnt/host/c/Users/João Lima/repo/worktrees/fl-1/api'], ports: ['3353→3000/tcp'] });
    const snapshot = withHostPaths({ available: true, containers: [app], volumes: [], images: [] }, root);
    const [group] = buildDockerResources(snapshot, onWindows).groups;
    expect(group).toMatchObject({ kind: 'environment', label: 'worktrees/fl-1' });
    expect(group?.containers[0]?.owner).toBe('código da aba Login, porta 3353');
  });
});
