import { describe, expect, it } from 'vitest';
import { TaskTab } from '../../task-tabs/domain/TaskTab';
import { TaskTabTitle } from '../../task-tabs/domain/TaskTabTitle';
import { Workspace } from '../../workspaces/domain/Workspace';
import { type WorkspaceRepository } from '../../workspaces/domain/WorkspaceRepository';
import { reminderElementId } from '../domain/ReminderBoardCards';
import { ManageWorkspaceRemindersUseCase } from './WorkspaceRemindersUseCases';

function tab(id: string, workspaceId: string): TaskTab {
  const title = TaskTabTitle.create(`Aba ${id}`);
  if (!title.ok) {
    throw new Error('título inválido no teste');
  }
  return TaskTab.create({ id, workspaceId, projectId: 'p', title: title.value, index: 1, workspaceDirectory: '/p', branchName: null, isRootTab: true, tmuxSessionName: `s_${id}`, portOffset: 1 });
}

function workspaces(): WorkspaceRepository {
  const store = new Map<string, Workspace>();
  for (const [id, reminders] of [['w1', ['tag antiga']], ['w2', []]] as const) {
    const created = Workspace.rehydrate({ id, name: id, projects: [], createdAt: 'c', reminders });
    if (created.ok) {
      store.set(id, created.value);
    }
  }
  return {
    findAll: async () => [...store.values()],
    findById: async (id) => store.get(id) ?? null,
    save: async (workspace) => void store.set(workspace.id, workspace),
    delete: async () => undefined,
    saveOrder: async () => undefined
  };
}

function setup() {
  const boards = new Map<string, string>();
  const changed: string[] = [];
  const patches: Array<{ workspaceId: string; replace?: boolean }> = [];
  const tabs = [tab('t1', 'w1'), tab('t2', 'w2')];
  let next = 0;
  const useCase = new ManageWorkspaceRemindersUseCase({
    workspaces: workspaces(),
    tabs: { findAll: async () => tabs, findByProject: async () => tabs, findById: async (id) => tabs.find((item) => item.id === id) ?? null, save: async () => undefined, saveMany: async () => undefined, delete: async () => undefined },
    boards: { load: async (id) => boards.get(id) ?? null, save: async (id, scene) => void boards.set(id, scene) },
    notifier: {
      flowAdded: (workspaceId, patch) => void patches.push({ workspaceId, ...(patch.replace ? { replace: true } : {}) }),
      remindersChanged: (workspaceId) => void changed.push(workspaceId)
    },
    newId: () => `r${++next}`,
    now: () => Date.UTC(2026, 11, 24)
  });
  const elements = (id: string) => (JSON.parse(boards.get(id) ?? '{"elements":[]}') as { elements: Array<Record<string, unknown>> }).elements;
  return { useCase, boards, changed, patches, elements };
}

describe('ManageWorkspaceRemindersUseCase (R79)', () => {
  it('pelo MCP só mexe no workspace da aba, com a origem "Claude da aba"', async () => {
    const { useCase, changed, patches, elements } = setup();
    const created = await useCase.add({ tabId: 't2' }, { title: 'Deploy', text: '- [ ] banco' });
    expect(created).toMatchObject({ id: 'r1', title: 'Deploy', origin: { kind: 'claude', tabName: 'Aba t2' }, createdAt: '2026-12-24T00:00:00.000Z' });
    expect((await useCase.list({ tabId: 't2' })).map((item) => item.title)).toEqual(['Deploy']);
    expect((await useCase.list({ tabId: 't1' })).map((item) => item.title)).toEqual(['tag antiga']);
    // Lembrete de outro workspace não existe para esta aba.
    await expect(useCase.update({ tabId: 't1' }, 'r1', { done: true })).rejects.toThrow('não encontrado');
    expect(changed).toEqual(['w2']);
    expect(patches).toEqual([{ workspaceId: 'w2', replace: true }]);
    expect(elements('w2').some((element) => element['id'] === reminderElementId('r1', 'body'))).toBe(true);
    expect(elements('w1')).toEqual([]);
    await expect(useCase.add({ tabId: 'nada' }, { title: 'x' })).rejects.toThrow('Aba não encontrada');
  });

  it('editar, concluir e remover regravam o cartão; pela janela a origem é a pessoa', async () => {
    const { useCase, elements } = setup();
    const created = await useCase.add({ workspaceId: 'w2' }, { title: 'PR' });
    expect(created.origin).toEqual({ kind: 'person' });
    await useCase.update({ workspaceId: 'w2' }, created.id, { done: true, text: 'detalhe' });
    expect(elements('w2').find((element) => element['id'] === reminderElementId(created.id, 'strike'))).toBeDefined();
    expect((await useCase.remove({ workspaceId: 'w2' }, created.id)).title).toBe('PR');
    expect(await useCase.list({ workspaceId: 'w2' })).toEqual([]);
    expect(elements('w2').filter((element) => element['isDeleted'] !== true)).toEqual([]);
  });

  it('tag antiga ganha cartão ao abrir o Quadro, com id fixo; abrir de novo não regrava', async () => {
    const { useCase, boards, elements } = setup();
    await useCase.syncCards('w1');
    const [migrated] = await useCase.list({ workspaceId: 'w1' });
    expect(elements('w1').some((element) => element['id'] === reminderElementId(migrated?.id ?? '', 'title'))).toBe(true);
    const saved = boards.get('w1');
    await useCase.syncCards('w1');
    expect(boards.get('w1')).toBe(saved);
  });

  it('quadro → lembrete: texto editado no cartão volta para o lembrete e avisa a janela', async () => {
    const { useCase, boards, changed, elements } = setup();
    const created = await useCase.add({ workspaceId: 'w2' }, { title: 'PR', text: '- [ ] revisar' });
    const scene = elements('w2').map((element) =>
      element['id'] === reminderElementId(created.id, 'body') ? { ...element, originalText: '☑ revisar\n☐ subir' } : element
    );
    const before = boards.get('w2');
    expect(await useCase.applyBoardEdits('w2', JSON.stringify({ elements: scene }))).toBe(1);
    expect((await useCase.list({ workspaceId: 'w2' }))[0]?.text).toBe('- [x] revisar\n- [ ] subir');
    // O quadro já tem o texto: nada volta para o arquivo.
    expect(boards.get('w2')).toBe(before);
    expect(changed).toEqual(['w2', 'w2']);
    expect(await useCase.applyBoardEdits('w2', JSON.stringify({ elements: scene }))).toBe(0);
    expect(await useCase.applyBoardEdits('w2', '{"elements":[]}')).toBe(0);
  });

  it('fila por workspace: criações ao mesmo tempo não se perdem', async () => {
    const { useCase } = setup();
    await Promise.all(['a', 'b', 'c'].map((title) => useCase.add({ workspaceId: 'w2' }, { title })));
    expect((await useCase.list({ workspaceId: 'w2' })).map((item) => item.title).sort()).toEqual(['a', 'b', 'c']);
  });
});
