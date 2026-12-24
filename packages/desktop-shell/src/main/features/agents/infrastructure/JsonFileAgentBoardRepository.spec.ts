import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { expectMode } from '@bento/test-support';
import { JsonFileAgentBoardRepository } from './JsonFileAgentBoardRepository';

const roots: string[] = [];
const scene = (label: string) => JSON.stringify({ type: 'excalidraw', version: 2, elements: [{ id: label }], files: {} });

function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-boards-'));
  roots.push(root);
  const dir = path.join(root, 'bento', 'agent-boards');
  return { repo: new JsonFileAgentBoardRepository(dir), dir };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

describe('JsonFileAgentBoardRepository', () => {
  it('sem arquivo: null', async () => {
    expect(await makeRepo().repo.load('w1')).toBeNull();
  });

  it('grava um .excalidraw por workspace, 0600 em pasta 0700, sem misturar', async () => {
    const { repo, dir } = makeRepo();
    await repo.save('w1', scene('a'));
    await repo.save('w2', scene('b'));
    expect(JSON.parse((await repo.load('w1')) ?? '')).toMatchObject({ elements: [{ id: 'a' }] });
    expect(JSON.parse((await repo.load('w2')) ?? '')).toMatchObject({ elements: [{ id: 'b' }] });
    expectMode(path.join(dir, 'w1.excalidraw'), 0o600);
    expectMode(dir, 0o700);
  });

  it('id que tenta sair da pasta é recusado', async () => {
    const { repo } = makeRepo();
    await expect(repo.save('../fora', scene('x'))).rejects.toThrow('Id de workspace inválido');
    await expect(repo.load('a/b')).rejects.toThrow('Id de workspace inválido');
  });

  it('cena inválida não é gravada', async () => {
    const { repo, dir } = makeRepo();
    await expect(repo.save('w1', '{"type":"outra"}')).rejects.toThrow('nada foi gravado');
    await expect(repo.save('w1', '{ quebrado')).rejects.toThrow('nada foi gravado');
    expect(fs.existsSync(path.join(dir, 'w1.excalidraw'))).toBe(false);
  });

  it('arquivo corrompido: avisa sem ecoar o conteúdo', async () => {
    const { repo, dir } = makeRepo();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'w1.excalidraw'), '{ segredo-quebrado');
    const error = await repo.load('w1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('Quadro de agentes corrompido');
    expect((error as Error).message).not.toContain('segredo');
  });
});
