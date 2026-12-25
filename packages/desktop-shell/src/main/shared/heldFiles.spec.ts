import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { holdFile, runInside, windowsOnly } from '@bento/test-support';
import { removeTree, renameWithRetry } from './heldFiles';
import { writeJsonAtomically } from './jsonFile';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-rename-'));
  dirs.push(dir);
  return dir;
}

const failing = (codes: string[]) => {
  const calls: string[] = [];
  const rename = async (): Promise<void> => {
    const code = codes.shift();
    calls.push(code ?? 'ok');
    if (code) {
      throw Object.assign(new Error(code), { code });
    }
  };
  return { rename, calls };
};

describe('trocar arquivo com outro programa olhando para ele', () => {
  it('arquivo preso por um instante: tenta de novo até entrar', async () => {
    const { rename, calls } = failing(['EBUSY', 'EPERM', 'EACCES']);
    await renameWithRetry('a', 'b', rename);
    expect(calls).toEqual(['EBUSY', 'EPERM', 'EACCES', 'ok']);
  });

  it('preso o tempo todo: desiste em menos de 1 s com o erro de verdade; outro erro sai na hora', async () => {
    const stuck = failing(Array.from({ length: 50 }, () => 'EPERM'));
    const started = Date.now();
    await expect(renameWithRetry('a', 'b', stuck.rename)).rejects.toThrow('EPERM');
    expect(Date.now() - started).toBeLessThan(1500);
    expect(stuck.calls.length).toBeLessThan(10);
    const missing = failing(['ENOENT']);
    await expect(renameWithRetry('a', 'b', missing.rename)).rejects.toThrow('ENOENT');
    expect(missing.calls).toEqual(['ENOENT']);
  });

  it('gravação que falha não deixa o temporário para trás', async () => {
    const dir = await tempDir();
    await fs.mkdir(path.join(dir, 'config.json', 'ocupado'), { recursive: true });
    await expect(writeJsonAtomically(path.join(dir, 'config.json'), { a: 1 })).rejects.toThrow();
    expect(await fs.readdir(dir)).toEqual(['config.json']);
  });

  windowsOnly('arquivo aberto por outro programa trava a troca').it('antivírus ou editor segurando o arquivo: a gravação espera e entra', async () => {
    const file = path.join(await tempDir(), 'config.json');
    await fs.writeFile(file, '{}');
    await holdFile(file, 250);
    await writeJsonAtomically(file, { novo: true });
    expect(JSON.parse(await fs.readFile(file, 'utf-8'))).toEqual({ novo: true });
  }, 20_000);
});

windowsOnly('programa rodando dentro da pasta a segura').describe('apagar pasta com um programa dentro', { timeout: 30_000 }, () => {
  async function deepFolder(): Promise<{ readonly root: string; readonly deep: string }> {
    const root = path.join(await tempDir(), 'ação');
    const deep = path.join(root, 'a', 'b', 'c', 'd');
    await fs.mkdir(deep, { recursive: true });
    return { root, deep };
  }

  it('programa que está saindo: espera e apaga tudo', async () => {
    const { root, deep } = await deepFolder();
    await runInside(deep, 700);
    await removeTree(root);
    await expect(fs.access(root)).rejects.toThrow('ENOENT');
  });

  it('programa que fica: desiste no mesmo tempo, em qualquer profundidade (a repetição do Node multiplica por nível)', async () => {
    const { root, deep } = await deepFolder();
    const program = await runInside(deep, 60_000);
    const started = Date.now();
    await expect(removeTree(root)).rejects.toThrow('EBUSY');
    expect(Date.now() - started).toBeLessThan(10_000);
    await program.release();
  });
});
