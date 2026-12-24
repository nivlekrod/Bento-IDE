import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type ProjectResourcesDto } from '@bento/core-domain';
import { afterAll, describe, expect, it } from 'vitest';
import { expectMode } from '@bento/test-support';
import { JsonFileResourcesReadingRepository } from './JsonFileResourcesReadingRepository';

const reading: ProjectResourcesDto = {
  generatedAt: '2026-12-23T00:00:00.000Z',
  projectRoot: '/p',
  worktrees: [],
  diskBytes: 10,
  memoryBytes: 0,
  docker: { available: false, groups: [], volumes: [], images: [], alerts: [] },
  reclaim: []
};

describe('JsonFileResourcesReadingRepository', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-readings-'));
  afterAll(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it('guarda a última leitura por projeto em 0600 (pasta 0700) e lê de volta depois de reabrir', async () => {
    const base = path.join(dir, 'readings');
    await new JsonFileResourcesReadingRepository(base).save('proj/1', reading);
    const file = path.join(base, 'proj_1.json');
    expectMode(file, 0o600);
    expectMode(base, 0o700);
    expect(await new JsonFileResourcesReadingRepository(base).load('proj/1')).toEqual(reading);
  });

  it('sem leitura, quebrada ou de outra versão: null (a tela lê de novo)', async () => {
    const base = path.join(dir, 'other');
    const repo = new JsonFileResourcesReadingRepository(base);
    expect(await repo.load('nada')).toBeNull();
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(path.join(base, 'quebrada.json'), '{');
    fs.writeFileSync(path.join(base, 'velha.json'), JSON.stringify({ version: 0, reading }));
    expect(await repo.load('quebrada')).toBeNull();
    expect(await repo.load('velha')).toBeNull();
  });
});
