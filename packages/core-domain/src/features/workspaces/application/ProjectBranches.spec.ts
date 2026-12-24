import { describe, expect, it } from 'vitest';
import { normalizeSharedPaths, Project } from '../domain/Project';
import { SetProjectSharedPathsUseCase } from './SetProjectSharedPathsUseCase';
import { ProjectPath } from '../domain/ProjectPath';
import { Workspace } from '../domain/Workspace';
import { type BranchInfo, type GitBranchGateway } from '../domain/GitBranchGateway';
import { type WorkspaceRepository } from '../domain/WorkspaceRepository';
import { WorkspaceName } from '../domain/WorkspaceName';
import { ListProjectBranchesUseCase } from './ListProjectBranchesUseCase';
import { SetProjectMainBranchesUseCase } from './SetProjectMainBranchesUseCase';

function buildWorkspace(): Workspace {
  const path = ProjectPath.create('/tmp/repo');
  const name = WorkspaceName.create('Falcon');
  if (!path.ok || !name.ok) {
    throw new Error('fixture inválida');
  }
  return Workspace.create({
    id: 'w1',
    name: name.value,
    projects: [Project.create({ id: 'p1', path: path.value })]
  });
}

class MemoryRepo implements WorkspaceRepository {
  public constructor(private workspace: Workspace) {}
  public async findAll(): Promise<ReadonlyArray<Workspace>> {
    return [this.workspace];
  }
  public async findById(id: string): Promise<Workspace | null> {
    return id === this.workspace.id ? this.workspace : null;
  }
  public async save(workspace: Workspace): Promise<void> {
    this.workspace = workspace;
  }
  public async delete(): Promise<void> {}
  public async saveOrder(): Promise<void> {}
}

const branches = (names: ReadonlyArray<string>): GitBranchGateway => ({
  listBranches: async (): Promise<ReadonlyArray<BranchInfo>> =>
    names.map((name, index) => ({ name, isCurrent: index === 0, isRemoteOnly: false }))
});

describe('Branches principais do projeto', () => {
  it('no Windows o repositório filho sai na forma nativa', async () => {
    const path = ProjectPath.create('c:/flake');
    const name = WorkspaceName.create('Flake');
    if (!path.ok || !name.ok) {
      throw new Error('fixture inválida');
    }
    const asked: string[] = [];
    const gateway: GitBranchGateway = {
      listBranches: async (directory) => {
        asked.push(directory);
        return [];
      }
    };
    const workspace = Workspace.create({ id: 'w1', name: name.value, projects: [Project.create({ id: 'p1', path: path.value })] });
    await new ListProjectBranchesUseCase(new MemoryRepo(workspace), gateway).execute({ workspaceId: 'w1', projectId: 'p1', repositoryPath: 'apps/web' });
    expect(asked).toEqual(['C:\\flake\\apps\\web']);
  });

  it('salva sem duplicados/vazios e projeto antigo começa vazio', async () => {
    const repo = new MemoryRepo(buildWorkspace());
    expect(buildWorkspace().projects[0]?.mainBranches).toEqual([]);

    const result = await new SetProjectMainBranchesUseCase(repo).execute({
      workspaceId: 'w1',
      projectId: 'p1',
      branches: [' main ', 'dev', 'dev', '  ']
    });
    expect(result.ok).toBe(true);
    const saved = await repo.findById('w1');
    expect(saved?.projects[0]?.mainBranches).toEqual(['main', 'dev']);
  });

  it('retorna erro para projeto ou workspace inexistente', async () => {
    const repo = new MemoryRepo(buildWorkspace());
    const useCase = new SetProjectMainBranchesUseCase(repo);
    expect((await useCase.execute({ workspaceId: 'x', projectId: 'p1', branches: [] })).ok).toBe(false);
    expect((await useCase.execute({ workspaceId: 'w1', projectId: 'x', branches: [] })).ok).toBe(false);
  });

  it('lista todas as branches e separa salvas removidas das que ainda existem', async () => {
    const repo = new MemoryRepo(buildWorkspace());
    await new SetProjectMainBranchesUseCase(repo).execute({
      workspaceId: 'w1',
      projectId: 'p1',
      branches: ['main', 'homolog', 'antiga']
    });

    const listed = await new ListProjectBranchesUseCase(repo, branches(['main', 'homolog', 'x'])).execute({
      workspaceId: 'w1',
      projectId: 'p1'
    });
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value.branches.map((b) => b.name)).toEqual(['main', 'homolog', 'x']);
      expect(listed.value.selected).toEqual(['main', 'homolog']);
      expect(listed.value.missing).toEqual(['antiga']);
    }
  });

  it('repositório sem branches devolve lista vazia', async () => {
    const repo = new MemoryRepo(buildWorkspace());
    const listed = await new ListProjectBranchesUseCase(repo, branches([])).execute({
      workspaceId: 'w1',
      projectId: 'p1'
    });
    expect(listed.ok && listed.value.branches.length === 0).toBe(true);
  });
});

describe('Pastas compartilhadas com as worktrees', () => {
  it('normaliza e rejeita caminhos inseguros', () => {
    expect(
      normalizeSharedPaths(['.claude/skills/', './a\\b', '../fora', '/abs', 'C:/x', '.git/hooks', 'a//b', ' ', '.claude/skills'])
    ).toEqual(['.claude/skills', 'a/b']);
  });

  it('salva por projeto e preserva as branches principais', async () => {
    const repo = new MemoryRepo(buildWorkspace());
    await new SetProjectMainBranchesUseCase(repo).execute({ workspaceId: 'w1', projectId: 'p1', branches: ['main'] });
    const result = await new SetProjectSharedPathsUseCase(repo).execute({
      workspaceId: 'w1',
      projectId: 'p1',
      paths: ['.claude/skills']
    });
    expect(result.ok).toBe(true);
    const project = (await repo.findById('w1'))?.projects[0];
    expect(project?.sharedPaths).toEqual(['.claude/skills']);
    expect(project?.mainBranches).toEqual(['main']);
    expect((await new SetProjectSharedPathsUseCase(repo).execute({ workspaceId: 'w1', projectId: 'x', paths: [] })).ok).toBe(false);
  });
});
