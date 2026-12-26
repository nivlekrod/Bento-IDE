import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeProgram } from '@bento/test-support';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installerCheck, tryOnce } from './windowsInstaller';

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
    await expect(tryOnce(NODE)(opens)).resolves.toBeUndefined();
    expect(JSON.parse(fs.readFileSync(seen, 'utf8'))).toEqual(['--only-open']);
    await expect(tryOnce(NODE)(fakeProgram(path.join(dir, 'instalador ruim'), 'process.exit(3);'))).rejects.toThrow('saída 3');
    await expect(tryOnce(NODE)(path.join(dir, 'sumiu.exe'))).rejects.toThrow('ENOENT');
  });

  it('a primeira abertura pode falhar só pela demora do antivírus: vale a segunda', async () => {
    const open = vi.fn(async () => undefined as void).mockRejectedValueOnce(new Error('UNKNOWN'));
    await expect(installerCheck(open)('C:\\pasta\\Setup.exe')).resolves.toBeUndefined();
    expect(open.mock.calls).toEqual([['C:\\pasta\\Setup.exe'], ['C:\\pasta\\Setup.exe']]);
  });

  it('barrado nas duas, avisa em português com o motivo', async () => {
    const open = vi.fn(async () => Promise.reject(new Error('UNKNOWN')));
    await expect(installerCheck(open)('C:\\pasta\\Setup.exe')).rejects.toThrow('o Windows não deixou abrir o instalador da versão nova (UNKNOWN)');
    expect(open).toHaveBeenCalledTimes(2);
  });
});
