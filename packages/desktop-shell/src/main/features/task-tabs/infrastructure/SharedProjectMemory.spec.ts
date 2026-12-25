import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectMode, holdFile, windowsOnly } from '@bento/test-support';
import { encodeClaudeProjectDir, projectRootOf, SharedProjectMemory } from './SharedProjectMemory';

let tmp: string;

async function write(file: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

/** Repositório com checkout principal e uma worktree (arquivo `.git` com `gitdir:`), como o Bento cria. */
async function repoWithWorktree(name: string): Promise<{ root: string; worktree: string }> {
  const root = path.join(tmp, 'projetos', name);
  const worktree = path.join(tmp, 'worktrees', name, 'aba-2-abc123');
  await fs.mkdir(path.join(root, '.git', 'worktrees', 'aba-2-abc123'), { recursive: true });
  await write(path.join(worktree, '.git'), `gitdir: ${root}/.git/worktrees/aba-2-abc123\n`);
  return { root, worktree };
}

function memoryOf(configDir: string, root: string): string {
  return path.join(configDir, 'projects', encodeClaudeProjectDir(root), 'memory');
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-memory-'));
});

afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('memória do Claude compartilhada por projeto', () => {
  it('nome da pasta igual ao do Claude Code e raiz do repo vista de uma worktree', async () => {
    expect(encodeClaudeProjectDir('/home/heloysa/.local/share/bento/worktrees/boss2-0/aba-2-0e4188')).toBe(
      '-home-heloysa--local-share-bento-worktrees-boss2-0-aba-2-0e4188'
    );
    const { root, worktree } = await repoWithWorktree('boss2.0');
    expect(await projectRootOf(worktree)).toBe(root);
    expect(await projectRootOf(root)).toBe(root);
    const plain = path.join(tmp, 'sem-git');
    await fs.mkdir(plain);
    expect(await projectRootOf(plain)).toBe(plain);
  });

  it('ambiente da pasta mãe usa a memória da pasta vinculada; sem a marca, não', async () => {
    const flake = path.join(tmp, 'flake');
    const environment = path.join(flake, 'worktrees', 'ant-1-abc');
    await fs.mkdir(environment, { recursive: true });
    expect(await projectRootOf(environment)).toBe(environment);
    await fs.writeFile(path.join(environment, '.bento-ambiente'), '{}');
    expect(await projectRootOf(environment)).toBe(flake);
  });

  it('raiz e worktree do mesmo projeto, em contas diferentes, usam a mesma pasta; outro projeto não', async () => {
    const boss = await repoWithWorktree('boss2.0');
    const outro = await repoWithWorktree('outro');
    const memory = new SharedProjectMemory({ baseDir: path.join(tmp, 'bento-memory'), sources: async () => [] });
    const fromRoot = await memory.prepare(boss.root);
    const fromWorktree = await memory.prepare(boss.worktree);
    expect(fromWorktree).toBe(fromRoot);
    expect(await memory.prepare(outro.worktree)).not.toBe(fromRoot);
    await write(path.join(fromWorktree, 'redmine-acesso-api.md'), 'token fica no cofre');
    expect(await fs.readdir(await memory.prepare(outro.root))).not.toContain('redmine-acesso-api.md');
    expectMode(fromRoot, 0o700);
  });

  it('junta as memórias das contas sem sobrescrever, só lendo as origens, e é idempotente', async () => {
    const { root, worktree } = await repoWithWorktree('boss2.0');
    const msb = path.join(tmp, 'contas', 'msb');
    const padrao = path.join(tmp, 'home', '.claude');
    await write(path.join(memoryOf(msb, root), 'MEMORY.md'), '- [Redmine](redmine-acesso-api.md): acesso pela API\n');
    await write(path.join(memoryOf(msb, root), 'redmine-acesso-api.md'), 'versão msb');
    await write(path.join(memoryOf(msb, root), 'backup', 'skill.md'), 'backup');
    await write(path.join(memoryOf(padrao, root), 'MEMORY.md'), '- [Estilo](estilo.md): explicar curto\n- [Redmine](redmine-acesso-api.md): acesso pela API\n');
    await write(path.join(memoryOf(padrao, root), 'estilo.md'), 'curto');
    await write(path.join(memoryOf(padrao, root), 'redmine-acesso-api.md'), 'versão padrão');
    const sources = [
      { label: 'msb', configDir: msb },
      { label: 'Claude padrão', configDir: padrao }
    ];
    const memory = new SharedProjectMemory({ baseDir: path.join(tmp, 'bento-memory'), sources: async () => sources });

    const target = await memory.prepare(worktree);
    const snapshot = async () => {
      const names = (await fs.readdir(target, { recursive: true })).sort();
      return { names, index: await fs.readFile(path.join(target, 'MEMORY.md'), 'utf-8') };
    };
    const first = await snapshot();
    expect(first.names).toEqual(
      ['.bento-memory-migrations.json', 'MEMORY.md', 'backup', path.join('backup', 'skill.md'), 'estilo.md', 'redmine-acesso-api.claude-padrao.md', 'redmine-acesso-api.md'].sort()
    );
    expect(await fs.readFile(path.join(target, 'redmine-acesso-api.md'), 'utf-8')).toBe('versão msb');
    expect(await fs.readFile(path.join(target, 'redmine-acesso-api.claude-padrao.md'), 'utf-8')).toBe('versão padrão');
    expect(first.index.split('\n').filter((line) => line.includes('[Redmine]'))).toHaveLength(1);
    expect(first.index).toContain('[Estilo](estilo.md)');
    expect(first.index).toContain('redmine-acesso-api.claude-padrao.md');

    await memory.prepare(root);
    expect(await snapshot()).toEqual(first);
    expect(await fs.readFile(path.join(memoryOf(padrao, root), 'redmine-acesso-api.md'), 'utf-8')).toBe('versão padrão');
  });

  it('o que o Claude apagar da memória compartilhada não volta da origem já migrada', async () => {
    const { root } = await repoWithWorktree('boss2.0');
    const msb = path.join(tmp, 'contas', 'msb');
    await write(path.join(memoryOf(msb, root), 'MEMORY.md'), '- [Velho](velho.md): obsoleto\n');
    await write(path.join(memoryOf(msb, root), 'velho.md'), 'obsoleto');
    const memory = new SharedProjectMemory({ baseDir: path.join(tmp, 'bento-memory'), sources: async () => [{ label: 'msb', configDir: msb }] });
    const target = await memory.prepare(root);
    await fs.rm(path.join(target, 'velho.md'));
    await fs.writeFile(path.join(target, 'MEMORY.md'), '');
    await memory.prepare(root);
    expect(await fs.readdir(target)).not.toContain('velho.md');
    expect(await fs.readFile(path.join(target, 'MEMORY.md'), 'utf-8')).toBe('');
  });

  windowsOnly('arquivo aberto por outro programa').it('índice preso por um instante: a memória que já estava nele fica', async () => {
    const { root } = await repoWithWorktree('boss2.0');
    const msb = path.join(tmp, 'contas', 'msb');
    await write(path.join(memoryOf(msb, root), 'MEMORY.md'), '- [Nova](nova.md)\n');
    const memory = new SharedProjectMemory({ baseDir: path.join(tmp, 'bento-memory'), sources: async () => [{ label: 'msb', configDir: msb }] });
    const index = path.join(tmp, 'bento-memory', encodeClaudeProjectDir(root), 'MEMORY.md');
    await write(index, '- [Antiga](antiga.md)\n');
    await holdFile(index, 250, 'everything');
    await memory.prepare(root);
    expect(await fs.readFile(index, 'utf-8')).toBe('- [Antiga](antiga.md)\n- [Nova](nova.md)\n');
  }, 30_000);

  it('duas abas abrindo ao mesmo tempo não duplicam nada', async () => {
    const { root, worktree } = await repoWithWorktree('boss2.0');
    const msb = path.join(tmp, 'contas', 'msb');
    await write(path.join(memoryOf(msb, root), 'MEMORY.md'), '- [A](a.md)\n');
    await write(path.join(memoryOf(msb, root), 'a.md'), 'a');
    const memory = new SharedProjectMemory({ baseDir: path.join(tmp, 'bento-memory'), sources: async () => [{ label: 'msb', configDir: msb }] });
    const [a, b] = await Promise.all([memory.prepare(root), memory.prepare(worktree)]);
    expect(a).toBe(b);
    expect((await fs.readdir(a)).sort()).toEqual(['.bento-memory-migrations.json', 'MEMORY.md', 'a.md']);
    expect(await fs.readFile(path.join(a, 'MEMORY.md'), 'utf-8')).toBe('- [A](a.md)\n');
  });
});
