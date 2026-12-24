import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testFolderMeasure } from '@bento/test-support';
import { FolderDiskUsageAdapter } from './FolderDiskUsageAdapter';

describe('FolderDiskUsageAdapter com o medidor real da máquina', () => {
  let base: string;
  let root: string;
  beforeAll(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-disco ação-'));
    root = path.join(base, 'raiz');
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.mkdirSync(path.join(root, 'worktrees/a'), { recursive: true });
    fs.mkdirSync(path.join(base, 'fora'));
    fs.writeFileSync(path.join(root, 'src/f'), Buffer.alloc(300_000, 1));
    fs.writeFileSync(path.join(root, 'worktrees/a/g'), Buffer.alloc(600_000, 1));
    fs.writeFileSync(path.join(base, 'fora/h'), Buffer.alloc(900_000, 1));
    fs.symlinkSync(path.join(base, 'fora'), path.join(root, 'node_modules'), 'junction');
  });
  afterAll(() => fs.promises.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it('mede depois do primeiro pedido, sem seguir links e sem a pasta excluída, e guarda em cache', async () => {
    let now = 0;
    const adapter = new FolderDiskUsageAdapter(testFolderMeasure, () => now);
    const request = { directory: root, exclude: [path.join(root, 'worktrees')] };

    expect((await adapter.sizesOf([request])).get(root)).toBeNull();
    await adapter.idle();
    const size = (await adapter.sizesOf([request])).get(root) ?? 0;
    expect(size).toBeGreaterThanOrEqual(300_000);
    expect(size).toBeLessThan(600_000);

    fs.writeFileSync(path.join(root, 'src/h'), Buffer.alloc(400_000, 1));
    await adapter.idle();
    expect((await adapter.sizesOf([request])).get(root)).toBe(size);

    now = 6 * 60_000;
    await adapter.sizesOf([request]);
    await adapter.idle();
    expect((await adapter.sizesOf([request])).get(root) ?? 0).toBeGreaterThan(size);
  });

  it('pasta que sumiu fica sem tamanho, em vez de zero', async () => {
    const gone = path.join(base, 'sumiu');
    const adapter = new FolderDiskUsageAdapter(testFolderMeasure);
    await adapter.sizesOf([{ directory: gone, exclude: [] }]);
    await adapter.idle();
    expect((await adapter.sizesOf([{ directory: gone, exclude: [] }])).get(gone)).toBeNull();
  });
});
