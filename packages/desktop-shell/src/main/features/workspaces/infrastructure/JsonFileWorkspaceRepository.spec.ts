import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Project, ProjectPath, Workspace, WorkspaceName } from '@bento/core-domain';
import { JsonFileWorkspaceRepository } from './JsonFileWorkspaceRepository';

const tempDirs: string[] = [];

async function createTempRegistryPath(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-registry-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'nested', 'registry.json');
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  );
});

describe('JsonFileWorkspaceRepository (Integração em Disco)', () => {
  it('retorna lista vazia quando arquivo ainda não existe e persiste atomicamente', async () => {
    const filePath = await createTempRegistryPath();
    const repo = new JsonFileWorkspaceRepository(filePath);

    expect(await repo.findAll()).toEqual([]);

    const nameRes = WorkspaceName.create('Falcon');
    const pathRes = ProjectPath.create('/home/dev/projeto-x');
    if (!nameRes.ok || !pathRes.ok) {
      throw new Error('Falha ao criar VOs de teste');
    }

    const ws = Workspace.create({ id: 'ws-1', name: nameRes.value });
    ws.attachProject(Project.create({ id: 'p-1', path: pathRes.value }));
    await repo.save(ws);

    const reloaded = await repo.findAll();
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0]?.name.value).toBe('Falcon');
    expect(reloaded[0]?.projects[0]?.path.value).toBe('/home/dev/projeto-x');

    const filesInDir = await fs.readdir(path.dirname(filePath));
    expect(filesInDir).toEqual(['registry.json']);

    await repo.delete('ws-1');
    expect(await repo.findAll()).toEqual([]);
  });

  it('rejeita leitura quando registry.json está corrompido ou fora do schema', async () => {
    const filePath = await createTempRegistryPath();
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, '{"version": 99, "workspaces": "invalido"}', 'utf-8');

    const repo = new JsonFileWorkspaceRepository(filePath);
    await expect(repo.findAll()).rejects.toThrow('Falha ao ler registry.json');
  });

  it('grava a ordem e a cor; registro antigo sem cor e cor desconhecida continuam abrindo', async () => {
    const filePath = await createTempRegistryPath();
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const base = { projects: [], createdAt: '2026-01-01T00:00:00.000Z' };
    await fs.writeFile(
      filePath,
      JSON.stringify({ version: 1, workspaces: [{ id: 'a', name: 'A', ...base }, { id: 'b', name: 'B', ...base, color: 'roxo-neon' }, { id: 'c', name: 'C', ...base, color: 'verde' }] })
    );
    const repo = new JsonFileWorkspaceRepository(filePath);
    expect((await repo.findAll()).map((item) => [item.id, item.color])).toEqual([['a', null], ['b', null], ['c', 'verde']]);
    await repo.saveOrder(['c', 'a', 'b']);
    expect((await repo.findAll()).map((item) => item.id)).toEqual(['c', 'a', 'b']);
    // Quem não veio na lista (criado no meio tempo) fica no fim, sem sumir.
    await repo.saveOrder(['b', 'c']);
    expect((await repo.findAll()).map((item) => item.id)).toEqual(['b', 'c', 'a']);
    const saved = JSON.parse(await fs.readFile(filePath, 'utf-8')) as { workspaces: Array<Record<string, unknown>> };
    expect(saved.workspaces.find((item) => item.id === 'c')?.['color']).toBe('verde');
    expect(saved.workspaces.find((item) => item.id === 'b')).not.toHaveProperty('color');
  });

  it('relê o registro quando ele muda por fora (outra janela, edição à mão)', async () => {
    const filePath = await createTempRegistryPath();
    const repo = new JsonFileWorkspaceRepository(filePath);
    const nameRes = WorkspaceName.create('Antes');
    if (!nameRes.ok) {
      throw new Error('Falha ao criar VO de teste');
    }
    await repo.save(Workspace.create({ id: 'ws-1', name: nameRes.value }));
    expect((await repo.findAll()).map((ws) => ws.toSnapshot().name)).toEqual(['Antes']);
    const raw = JSON.parse(await fs.readFile(filePath, 'utf-8')) as { workspaces: Array<{ name: string }> };
    raw.workspaces[0]!.name = 'Depois';
    await fs.writeFile(`${filePath}.tmp`, JSON.stringify(raw), 'utf-8');
    await fs.rename(`${filePath}.tmp`, filePath);
    expect((await repo.findAll()).map((ws) => ws.toSnapshot().name)).toEqual(['Depois']);
  });

  it('lembretes (R79): lê a tag antiga e o item juntos, descarta só o item ilegível e grava tudo como item', async () => {
    const filePath = await createTempRegistryPath();
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const item = { id: 'r1', title: 'Deploy', text: '- [ ] banco', done: true, createdAt: 't', origin: { kind: 'claude', tabName: 'Aba 2' } };
    const legacy = { id: 'w', name: 'W', projects: [], createdAt: '2026-01-01', reminders: ['revisar PR', item, { title: 'sem id' }, { ...item, id: 'r2', origin: 'estranho' }] };
    await fs.writeFile(filePath, JSON.stringify({ version: 1, workspaces: [legacy] }));
    const repo = new JsonFileWorkspaceRepository(filePath);
    const [workspace] = await repo.findAll();
    expect(workspace?.reminders.map((reminder) => [reminder.title, reminder.done, reminder.origin.kind])).toEqual([
      ['revisar PR', false, 'person'],
      ['Deploy', true, 'claude'],
      ['Deploy', true, 'person']
    ]);
    if (workspace) {
      await repo.save(workspace);
    }
    const written = JSON.parse(await fs.readFile(filePath, 'utf8')) as { workspaces: Array<{ reminders: unknown[] }> };
    expect(written.workspaces[0]?.reminders.every((reminder) => typeof reminder === 'object')).toBe(true);
    expect((await new JsonFileWorkspaceRepository(filePath).findAll())[0]?.reminders).toEqual(workspace?.reminders);
  });
});
