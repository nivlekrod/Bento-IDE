import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectMode } from '@bento/test-support';
import { JsonFileRestartPlaceRepository } from './JsonFileRestartPlaceRepository';

describe('Lugar da volta depois de "Reiniciar agora"', () => {
  it('grava só ids em 0600, lê uma vez e apaga; estragado ou sem lugar = nada', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-restart-place-'));
    const file = path.join(dir, 'cfg', 'restart-place.json');
    const repo = new JsonFileRestartPlaceRepository(file);
    expect(await repo.take()).toBeNull();
    const saved = { place: { workspaceId: 'w1', projectId: 'p1', tabId: 't1' }, savedAt: 42 };
    await repo.save(saved);
    expectMode(file, 0o600);
    expect(await repo.take()).toEqual(saved);
    expect(await repo.take()).toBeNull();
    await repo.save(saved);
    await repo.save(null);
    expect(await repo.take()).toBeNull();
    await fs.writeFile(file, '{"version":1,"place":{"workspaceId":"../x"}}');
    expect(await repo.take()).toBeNull();
    await expect(fs.access(file)).rejects.toThrow();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});
