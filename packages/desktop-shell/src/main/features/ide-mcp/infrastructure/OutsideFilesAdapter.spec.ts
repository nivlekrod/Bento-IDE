import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { testGit } from '@bento/test-support';
import { isSensitivePath, OutsideFilesAdapter, parseWorktreeList } from './OutsideFilesAdapter';

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento-outside-')));
afterAll(() => fs.promises.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('arquivos fora da aba', () => {
  it('lê as pastas do git worktree list --porcelain', () => {
    expect(parseWorktreeList('worktree /a\nHEAD 1\nbranch refs/heads/x\n\nworktree /b c\nHEAD 2\n')).toEqual(['/a', '/b c']);
  });

  it('segredo provável e pastas do sistema nunca viram cópia', () => {
    for (const file of ['/p/.env', '/p/.env.local', '/p/id_ed25519', '/p/chave.pem', '/h/.ssh/config', '/h/.config/bento/x.json', '/proc/1/environ']) {
      expect(isSensitivePath(file, '/h')).toBe(true);
    }
    expect(isSensitivePath('/p/tests/fitness/escopo_contrato.spec.ts', '/h')).toBe(false);
  });

  it('no Windows, as pastas de credencial do usuário também não viram cópia', () => {
    const home = 'C:\\Users\\Ana';
    for (const file of ['AppData\\Roaming\\bento\\x.json', 'appdata\\local\\BENTO\\worktrees\\x', 'AppData\\Roaming\\Microsoft\\Protect\\chave', '.ssh\\config', 'proj\\.env', 'AppData\\Roaming\\gcloud\\x']) {
      expect([file, isSensitivePath(`${home}\\${file}`, home)]).toEqual([file, true]);
    }
    expect(isSensitivePath('C:\\Users\\Ana\\proj\\src\\a.ts', home)).toBe(false);
  });

  it('cópia nova a cada abertura; a aba que não existe mais perde as cópias', async () => {
    const original = path.join(base, 'a.ts');
    fs.writeFileSync(original, 'v1');
    const files = new OutsideFilesAdapter({ copiesRoot: path.join(base, 'copias'), home: path.join(base, 'home'), git: testGit });
    const copy = await files.copyForViewing('aba1', original);
    fs.writeFileSync(original, 'v2');
    expect(await files.copyForViewing('aba1', original)).toBe(copy);
    expect(fs.readFileSync(copy, 'utf-8')).toBe('v2');
    await files.copyForViewing('aba2', original);
    await files.pruneExcept(new Set(['aba2']));
    expect(fs.readdirSync(path.join(base, 'copias'))).toEqual(['aba2']);
    await expect(files.copyForViewing('../x', original)).rejects.toThrow('inválida');
  });
});
