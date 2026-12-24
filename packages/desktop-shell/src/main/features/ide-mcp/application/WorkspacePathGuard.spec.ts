import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { windowsOnly } from '@bento/test-support';
import { resolveAnywhere, resolveForViewing, resolveInsideWorkspace, toWorkspaceRelative } from './WorkspacePathGuard';

let base: string;
let root: string;
let outside: string;

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento-guard-')));
  root = path.join(base, 'Projeto São José');
  outside = path.join(base, 'fora');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(root, 'src', 'ação nova.ts'), 'export {};\n');
  fs.writeFileSync(path.join(outside, 'segredo.txt'), 'x');
  fs.symlinkSync(outside, path.join(root, 'atalho'), 'junction');
  fs.symlinkSync(path.join(root, 'src'), path.join(root, 'fonte'), 'junction');
});

afterAll(() => fs.promises.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('guarda da pasta da aba', () => {
  it('aceita espaço e acento, e arquivo que ainda não existe', async () => {
    expect(await resolveInsideWorkspace(root, 'src/ação nova.ts')).toBe(path.join(root, 'src', 'ação nova.ts'));
    expect(await resolveInsideWorkspace(root, 'src/novo/b.ts')).toBe(path.join(root, 'src', 'novo', 'b.ts'));
  });

  it('pasta ligada (junction ou symlink): para dentro resolve o destino, para fora é recusada', async () => {
    expect(await resolveInsideWorkspace(root, 'fonte/ação nova.ts')).toBe(path.join(root, 'src', 'ação nova.ts'));
    await expect(resolveInsideWorkspace(root, 'atalho/segredo.txt')).rejects.toThrow('fora');
    await expect(resolveInsideWorkspace(root, 'atalho/novo.txt')).rejects.toThrow('fora');
  });

  it('pasta vizinha com o mesmo começo de nome não conta como dentro', async () => {
    fs.mkdirSync(`${root}-copia`);
    await expect(resolveInsideWorkspace(root, `${root}-copia/a.ts`)).rejects.toThrow('fora');
  });

  it('aba aberta por um link (junction, subst, nome curto): o caminho volta escrito como a aba, não como o destino', async () => {
    const linked = path.join(base, 'aberta-por-link');
    fs.symlinkSync(root, linked, 'junction');
    const file = await resolveInsideWorkspace(linked, 'src/ação nova.ts');
    expect(file).toBe(path.join(linked, 'src', 'ação nova.ts'));
    expect(toWorkspaceRelative(linked, file)).toBe('src/ação nova.ts');
    expect(await resolveInsideWorkspace(linked, path.join(root, 'src', 'ação nova.ts'))).toBe(file);
    expect(await resolveForViewing(linked, base, '../fora/segredo.txt')).toBe(path.join(outside, 'segredo.txt'));
    await expect(resolveInsideWorkspace(linked, 'atalho/segredo.txt')).rejects.toThrow('fora');
  });

  it('o caminho mostrado usa / em qualquer sistema', () => {
    expect(toWorkspaceRelative(root, path.join(root, 'src', 'a.ts'))).toBe('src/a.ts');
    expect(toWorkspaceRelative(root, root)).toBe('.');
    expect(toWorkspaceRelative(root, path.join(outside, 'segredo.txt'))).toBeNull();
  });
});

windowsOnly('regras de nome e de unidade que só existem no NTFS').describe('guarda da pasta da aba no Windows', () => {
  it('caixa e barra diferentes são o mesmo arquivo, devolvido como está no disco', async () => {
    const real = path.join(root, 'src', 'ação nova.ts');
    expect(await resolveInsideWorkspace(root.toUpperCase(), 'SRC\\AÇÃO NOVA.TS')).toBe(real);
    expect(await resolveInsideWorkspace(root, real.replaceAll('\\', '/').toLowerCase())).toBe(real);
    expect(toWorkspaceRelative(root.toLowerCase(), real)).toBe('src/ação nova.ts');
  });

  it('outra unidade, rede, dispositivo e fluxo escondido são recusados em toda entrada', async () => {
    for (const input of ['Q:\\x.ts', '\\\\localhost\\c$\\x.ts', '\\\\.\\pipe\\x', 'NUL', 'src\\a.ts:oculto', 'src\\a.ts.']) {
      await expect(resolveInsideWorkspace(root, input)).rejects.toThrow('fora');
      await expect(resolveForViewing(root, base, input)).rejects.toThrow('fora');
    }
    for (const input of ['\\\\localhost\\c$\\x.ts', '\\\\.\\pipe\\x', 'NUL', 'src\\a.ts:oculto']) {
      await expect(resolveAnywhere(root, input)).rejects.toThrow('fora');
    }
  });
});
