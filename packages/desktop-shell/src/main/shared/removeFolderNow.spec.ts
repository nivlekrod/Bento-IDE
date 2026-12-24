import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { removeFolderNow } from './removeFolderNow';

let root = '';

afterEach(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('removeFolderNow', () => {
  it('apaga a pasta inteira num caminho com acento (o `rmSync` do Node 24 não apaga e não avisa) e nunca atravessa um link', () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento usuário João-'));
    const outside = path.join(root, 'de fora');
    const folder = path.join(root, 'perfil');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'fica.txt'), 'x');
    fs.mkdirSync(path.join(folder, 'a', 'ção'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'a', 'ção', 'cookies'), 'x');
    fs.symlinkSync(outside, path.join(folder, 'ligada'), 'junction');

    removeFolderNow(folder);

    expect([fs.existsSync(folder), fs.existsSync(path.join(outside, 'fica.txt'))]).toEqual([false, true]);
    removeFolderNow(folder);
  });
});
