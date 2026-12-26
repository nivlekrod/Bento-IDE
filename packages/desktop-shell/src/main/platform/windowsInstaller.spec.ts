import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeProgram } from '@bento/test-support';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installerCheck } from './windowsInstaller';

const NODE = { command: process.execPath, env: {} };
let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento instalação-'));
});
afterEach(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

describe('o instalador baixado abre antes de o Bento contar com ele (R75)', () => {
  it('abre de verdade o arquivo, noutro processo, e diz por que não abriu', async () => {
    const seen = path.join(dir, 'opções.json');
    const opens = fakeProgram(path.join(dir, 'instalador bom'), `fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify(args));`);
    await expect(installerCheck(NODE)(opens)).resolves.toBeUndefined();
    expect(JSON.parse(fs.readFileSync(seen, 'utf8'))).toEqual(['--only-open']);
    await expect(installerCheck(NODE)(fakeProgram(path.join(dir, 'instalador ruim'), 'process.exit(3);'))).rejects.toThrow('o instalador da versão nova não abriu (saída 3)');
    await expect(installerCheck(NODE)(path.join(dir, 'sumiu.exe'))).rejects.toThrow('não abriu (ENOENT)');
  });
});
