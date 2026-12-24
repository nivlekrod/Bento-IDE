import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectMode } from '@bento/test-support';
import { MtimeCachedJsonFile } from './cachedJsonFile';

let dir = '';
let file = '';
let parses = 0;

function parseCount(raw: unknown): { readonly count: number } {
  parses += 1;
  const value = (raw as { count?: unknown }).count;
  if (typeof value !== 'number') {
    throw new Error('formato inválido');
  }
  return { count: value };
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-cached-json-'));
  file = path.join(dir, 'data.json');
  parses = 0;
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('MtimeCachedJsonFile', () => {
  it('lê e valida uma vez enquanto o arquivo não muda', async () => {
    await fs.writeFile(file, '{"count":1}');
    const cached = new MtimeCachedJsonFile(file, parseCount);
    expect(await cached.read()).toEqual({ count: 1 });
    expect(await cached.read()).toEqual({ count: 1 });
    expect(parses).toBe(1);
  });

  it('relê quando o arquivo muda no disco (no lugar ou trocado por rename)', async () => {
    await fs.writeFile(file, '{"count":1}');
    const cached = new MtimeCachedJsonFile(file, parseCount);
    await cached.read();
    await fs.writeFile(file, '{"count":22}');
    expect(await cached.read()).toEqual({ count: 22 });
    await fs.writeFile(`${file}.tmp`, '{"count":3}');
    await fs.rename(`${file}.tmp`, file);
    expect(await cached.read()).toEqual({ count: 3 });
  });

  it('gravar é atômico (0600) e já deixa o valor em memória, sem reler', async () => {
    const cached = new MtimeCachedJsonFile(file, parseCount);
    await cached.write({ count: 7 });
    const parsesAfterWrite = parses;
    expect(await cached.read()).toEqual({ count: 7 });
    expect(parses).toBe(parsesAfterWrite);
    expectMode(file, 0o600);
    expect((await fs.readdir(dir)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('arquivo ausente ou inválido falha como antes (o repositório decide)', async () => {
    const cached = new MtimeCachedJsonFile(file, parseCount);
    await expect(cached.read()).rejects.toMatchObject({ code: 'ENOENT' });
    await fs.writeFile(file, '{"outro":1}');
    await expect(cached.read()).rejects.toThrow(/formato inválido/);
  });
});
