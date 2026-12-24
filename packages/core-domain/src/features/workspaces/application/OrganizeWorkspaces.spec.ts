import { describe, expect, it } from 'vitest';
import { Workspace } from '../domain/Workspace';
import { WorkspaceName } from '../domain/WorkspaceName';
import { type WorkspaceRepository } from '../domain/WorkspaceRepository';
import { ReorderWorkspacesUseCase, SetWorkspaceColorUseCase } from './OrganizeWorkspacesUseCases';

function repo(names: ReadonlyArray<string>): WorkspaceRepository & { order: () => string[] } {
  let items = names.map((name) => {
    const created = WorkspaceName.create(name);
    if (!created.ok) {
      throw created.error;
    }
    return Workspace.create({ id: name, name: created.value, createdAt: '2026-01-01T00:00:00.000Z' });
  });
  return {
    findAll: async () => items,
    findById: async (id) => items.find((item) => item.id === id) ?? null,
    save: async (workspace) => void (items = items.map((item) => (item.id === workspace.id ? workspace : item))),
    delete: async () => undefined,
    saveOrder: async (ids) => void (items = ids.flatMap((id) => items.filter((item) => item.id === id))),
    order: () => items.map((item) => item.id)
  };
}

describe('organizar workspaces', () => {
  it('reordena com todos os ids, cada um uma vez; recusa faltando, repetido ou desconhecido', async () => {
    const repository = repo(['boss', 'bento', 'flake']);
    const reorder = new ReorderWorkspacesUseCase(repository);
    const result = await reorder.execute({ orderedIds: ['flake', 'boss', 'bento'] });
    expect(result.ok && result.value.map((item) => item.id)).toEqual(['flake', 'boss', 'bento']);
    expect(repository.order()).toEqual(['flake', 'boss', 'bento']);
    for (const bad of [['flake', 'boss'], ['flake', 'boss', 'boss'], ['flake', 'boss', 'outro']]) {
      expect((await reorder.execute({ orderedIds: bad })).ok).toBe(false);
    }
    expect(repository.order()).toEqual(['flake', 'boss', 'bento']);
  });

  it('cor entra no snapshot só quando escolhida; null tira', async () => {
    const repository = repo(['boss']);
    const setColor = new SetWorkspaceColorUseCase(repository);
    const colored = await setColor.execute({ workspaceId: 'boss', color: 'verde' });
    expect(colored.ok && colored.value.color).toBe('verde');
    const cleared = await setColor.execute({ workspaceId: 'boss', color: null });
    expect(cleared.ok && 'color' in cleared.value).toBe(false);
    expect((await setColor.execute({ workspaceId: 'nada', color: 'azul' })).ok).toBe(false);
    const rehydrated = Workspace.rehydrate({ id: 'x', name: 'x', projects: [], createdAt: 'c', color: 'rosa' });
    expect(rehydrated.ok && rehydrated.value.color).toBe('rosa');
  });
});
