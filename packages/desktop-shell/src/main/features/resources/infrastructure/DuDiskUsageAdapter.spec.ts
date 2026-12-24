import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { windowsPending } from '@bento/test-support';
import { DuDiskUsageAdapter, parseDuKilobytes } from './DuDiskUsageAdapter';

describe('parseDuKilobytes', () => {
  it('lê o total do du em bytes', () => {
    expect(parseDuKilobytes('804\t/tmp/root\n')).toBe(804 * 1024);
    expect(parseDuKilobytes('')).toBeNull();
  });
});

windowsPending('M5', 'medir pasta sem du').describe('DuDiskUsageAdapter com du real', () => {
  let root: string;
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-du-'));
    fs.mkdirSync(path.join(root, 'src'));
    fs.mkdirSync(path.join(root, 'worktrees/a'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/f'), Buffer.alloc(300_000, 1));
    fs.writeFileSync(path.join(root, 'worktrees/a/g'), Buffer.alloc(600_000, 1));
    fs.symlinkSync('/usr', path.join(root, 'node_modules'));
  });
  afterAll(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it('mede depois do primeiro pedido, sem seguir links e sem a pasta excluída, e guarda em cache', async () => {
    let now = 0;
    const adapter = new DuDiskUsageAdapter('/usr/bin/du', () => now);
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
});
