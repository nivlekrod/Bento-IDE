import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectMode } from '@bento/test-support';
import { handleRpcMessage } from './McpProtocol';
import { type IdeBridge } from './ToolTypes';
import { OutsideFilesAdapter } from '../infrastructure/OutsideFilesAdapter';
import { resolveForViewing } from './WorkspacePathGuard';

let base: string;
let linked: string;
let tab: string;
let neighbor: string;
let farWorktree: string;
let outsideFiles: OutsideFilesAdapter;
const calls: Array<{ method: string; params: unknown }> = [];
const bridge: IdeBridge = {
  call: async (_tab, method, params) => {
    calls.push({ method, params });
    return null;
  }
};

async function tool(name: string, args: unknown): Promise<{ text: string; isError: boolean }> {
  const reply = await handleRpcMessage(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    {
      tabId: 't',
      workspaceDirectory: tab,
      projectDirectory: linked,
      bridge,
      fileOrigin: { describe: async (file) => `origem de ${path.basename(file)}` },
      outsideFiles,
      resources: { forTab: () => Promise.reject(new Error('sem recursos')) },
      recordings: { toGif: () => Promise.reject(new Error('sem gif')), addFlow: () => Promise.reject(new Error('sem quadro')) }
    }
  );
  const result = (reply as { result: { content: Array<{ text: string }>; isError?: boolean } }).result;
  return { text: result.content[0]!.text, isError: result.isError === true };
}

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento-open-')));
  linked = path.join(base, 'FLAKE-IA');
  tab = path.join(linked, 'worktrees', 'aba-4');
  neighbor = path.join(linked, 'worktrees', 'FL-1', 'chat', 'tasks.py');
  fs.mkdirSync(tab, { recursive: true });
  fs.mkdirSync(path.dirname(neighbor), { recursive: true });
  fs.writeFileSync(path.join(tab, 'a.ts'), 'a');
  fs.writeFileSync(neighbor, 'x = 1\n');
  fs.writeFileSync(path.join(linked, 'CLAUDE.md'), '# raiz');
  fs.writeFileSync(path.join(base, 'segredo.txt'), 'x');
  fs.symlinkSync(base, path.join(tab, 'atalho'), 'junction');
  // Worktree que o Bento cria fora da pasta vinculada (~/.local/share/bento/worktrees/...).
  farWorktree = path.join(base, 'bento-worktrees', 'aba-9', 'app.ts');
  fs.mkdirSync(path.dirname(farWorktree), { recursive: true });
  fs.writeFileSync(farWorktree, 'export {}\n');
  fs.writeFileSync(path.join(base, '.env'), 'TOKEN=x');
  outsideFiles = new OutsideFilesAdapter({
    copiesRoot: path.join(base, 'copias'),
    home: path.join(base, 'home'),
    git: async () => `worktree ${linked}\nHEAD abc\n\nworktree ${path.dirname(farWorktree)}\nHEAD def\n`
  });
});
afterAll(() => fs.promises.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('resolveForViewing', () => {
  it('aceita a aba, worktree vizinha e raiz da pasta vinculada; relativo parte da aba', async () => {
    expect(await resolveForViewing(tab, linked, 'a.ts')).toBe(path.join(tab, 'a.ts'));
    expect(await resolveForViewing(tab, linked, '../FL-1/chat/tasks.py')).toBe(neighbor);
    expect(await resolveForViewing(tab, linked, path.join(linked, 'CLAUDE.md'))).toBe(path.join(linked, 'CLAUDE.md'));
  });

  it('aceita worktree do projeto fora da pasta vinculada (git worktree list)', async () => {
    expect(await resolveForViewing(tab, linked, farWorktree, async () => [path.dirname(farWorktree)])).toBe(farWorktree);
    await expect(resolveForViewing(tab, linked, farWorktree)).rejects.toThrow('fora');
  });

  it('recusa fora da pasta vinculada, mesmo por link simbólico', async () => {
    await expect(resolveForViewing(tab, linked, path.join(base, 'segredo.txt'))).rejects.toThrow('fora');
    await expect(resolveForViewing(tab, linked, 'atalho/segredo.txt')).rejects.toThrow('fora');
    await expect(resolveForViewing(tab, linked, '/etc/passwd')).rejects.toThrow('fora');
  });
});

describe('abrir fora da pasta da aba', () => {
  it('open_file abre a worktree vizinha e diz a origem', async () => {
    const result = await tool('open_file_at_line', { path: neighbor, line: 3 });
    expect(result).toEqual({ text: 'Aberto worktrees/FL-1/chat/tasks.py:3 (fora da pasta da aba: origem de tasks.py)', isError: false });
    expect(calls.at(-1)).toEqual({ method: 'openFile', params: { absolutePath: neighbor, line: 3, column: 1, origin: 'origem de tasks.py' } });
  });

  it('arquivo da aba continua sem origem', async () => {
    expect((await tool('open_file', { path: 'a.ts' })).text).toBe('Aberto a.ts');
    expect(calls.at(-1)?.params).toMatchObject({ origin: null });
  });

  it('reveal_file fora da aba não mexe na árvore', async () => {
    const before = calls.length;
    const result = JSON.parse((await tool('reveal_file', { path: path.join(linked, 'CLAUDE.md') })).text);
    expect(result).toEqual({ revealed: null, outsideTab: 'CLAUDE.md', origin: 'origem de CLAUDE.md' });
    expect(calls.length).toBe(before);
  });

  it('open_file abre direto a worktree do projeto que fica fora da pasta vinculada', async () => {
    const result = await tool('open_file', { path: farWorktree });
    expect(result).toEqual({ text: `Aberto ${farWorktree} (fora da pasta da aba: origem de app.ts)`, isError: false });
    expect(calls.at(-1)?.params).toMatchObject({ absolutePath: farWorktree });
  });

  it('fora do projeto: abre uma cópia só leitura, nunca o original', async () => {
    const original = path.join(base, 'segredo.txt');
    const result = await tool('open_file', { path: original });
    expect(result.text).toBe(`Aberto ${original} (fora da pasta da aba: cópia só leitura, some ao fechar a aba)`);
    const copy = (calls.at(-1)?.params as { absolutePath: string }).absolutePath;
    expect(copy.startsWith(path.join(base, 'copias', 't'))).toBe(true);
    expect(fs.readFileSync(copy, 'utf-8')).toBe('x');
    expectMode(copy, 0o400);
    await outsideFiles.removeTab('t');
    expect(fs.existsSync(path.join(base, 'copias', 't'))).toBe(false);
  });

  it('arquivo de segredo fora do projeto não vira cópia', async () => {
    const before = calls.length;
    const result = await tool('open_file', { path: path.join(base, '.env') });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('segredo');
    expect(calls.length).toBe(before);
  });

  it('reveal_file fora do projeto continua recusado', async () => {
    expect((await tool('reveal_file', { path: path.join(base, 'segredo.txt') })).isError).toBe(true);
  });

  it('editar continua só dentro da aba', async () => {
    const before = calls.length;
    const edit = await tool('apply_edit', { path: neighbor, edits: [{ old_text: 'x', new_text: 'y' }] });
    expect(edit.isError).toBe(true);
    expect(fs.readFileSync(neighbor, 'utf-8')).toBe('x = 1\n');
    expect(calls.length).toBe(before);
  });
});
