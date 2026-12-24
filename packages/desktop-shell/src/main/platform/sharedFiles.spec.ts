import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { linuxOnly, testSharedFiles, windowsOnly } from '@bento/test-support';
import { createSharedFiles } from './sharedFiles';

let dir: string;
let source: string;
let dest: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-arquivo-'));
  source = path.join(dir, 'configuração local.json');
  dest = path.join(dir, 'worktree.json');
  fs.writeFileSync(source, 'v1');
});

afterEach(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('arquivo compartilhado com a worktree', () => {
  it('é o mesmo arquivo dos dois lados; tirar da worktree não mexe no da raiz', async () => {
    expect(await testSharedFiles.share(source, dest)).toBe('linked');
    fs.writeFileSync(dest, 'v2');
    expect(fs.readFileSync(source, 'utf-8')).toBe('v2');
    expect(await testSharedFiles.isShared(dest, source)).toBe(true);
    fs.unlinkSync(dest);
    expect(fs.readFileSync(source, 'utf-8')).toBe('v2');
  });

  it('nunca sobrescreve o que já existe', async () => {
    fs.writeFileSync(dest, 'da branch');
    await expect(testSharedFiles.share(source, dest)).rejects.toThrow('EEXIST');
    expect(fs.readFileSync(dest, 'utf-8')).toBe('da branch');
    expect(await testSharedFiles.isShared(dest, source)).toBe(false);
  });

  it('o próprio arquivo da raiz não conta como compartilhado, mesmo já ligado a outra worktree', async () => {
    await testSharedFiles.share(source, dest);
    expect(await testSharedFiles.isShared(source, source)).toBe(false);
    const through = path.join(dir, 'atalho');
    fs.symlinkSync(dir, through, 'junction');
    expect(await testSharedFiles.isShared(path.join(through, path.basename(source)), source)).toBe(false);
  });

  linuxOnly('symlink de arquivo exige permissão no Windows').it('Linux: symlink, como sempre foi', async () => {
    await testSharedFiles.share(source, dest);
    expect(fs.readlinkSync(dest)).toBe(source);
  });

  windowsOnly('hardlink é o link de arquivo que não pede permissão').it('Windows: outro disco não aceita hardlink e vira cópia independente', async () => {
    const files = createSharedFiles('win32', () => Promise.reject(Object.assign(new Error('EXDEV'), { code: 'EXDEV' })));
    expect(await files.share(source, dest)).toBe('copied');
    fs.writeFileSync(dest, 'só daqui');
    expect(fs.readFileSync(source, 'utf-8')).toBe('v1');
    expect(await files.isShared(dest, source)).toBe(false);
    await expect(files.share(source, dest)).rejects.toThrow('EEXIST');
  });
});
