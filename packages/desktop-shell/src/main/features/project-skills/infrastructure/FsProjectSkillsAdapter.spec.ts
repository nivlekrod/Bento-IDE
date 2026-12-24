import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit, testSharedFiles } from '@bento/test-support';
import { FileSkillCatalogAdapter } from './FileSkillCatalogAdapter';
import { FsProjectSkillsAdapter } from './FsProjectSkillsAdapter';
import { SKILL_MARKER_FILE } from './skillFolder';

const CATALOG_DIR = path.resolve(__dirname, '../../../../../resources/skills');
let tmp: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync(GIT_BINARY, ['-C', cwd, ...args], { encoding: 'utf-8' });
}

async function repo(name: string): Promise<string> {
  const dir = path.join(tmp, name);
  await fs.mkdir(dir, { recursive: true });
  git(dir, 'init', '-q');
  git(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
  return dir;
}

async function setup() {
  const catalog = new FileSkillCatalogAdapter(CATALOG_DIR);
  const skill = (await catalog.list()).find((item) => item.name === 'bento-abas');
  if (!skill) {
    throw new Error('bento-abas fora do catálogo');
  }
  return { adapter: new FsProjectSkillsAdapter(catalog, testGit, testSharedFiles), skill };
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-skills-'));
});

afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('skills do Bento em arquivos de verdade (git real)', () => {
  it('skill versionada pelo time e baixada com CRLF continua igual à do Bento', async () => {
    const project = await repo('crlf');
    const { adapter, skill } = await setup();
    await adapter.install(project, skill);
    const file = path.join(project, '.claude/skills/bento-abas/SKILL.md');
    await fs.writeFile(file, (await fs.readFile(file, 'utf-8')).replaceAll('\n', '\r\n'));
    expect((await adapter.inspect(project, 'bento-abas')).hash).toBe(skill.hash);
    await fs.appendFile(file, 'mudança do time');
    expect((await adapter.inspect(project, 'bento-abas')).hash).not.toBe(skill.hash);
  });

  it('instala em .claude/skills/bento-abas com a marca e fora do git; remover desfaz os dois', async () => {
    const project = await repo('proj');
    const { adapter, skill } = await setup();
    await adapter.install(project, skill);
    const dir = path.join(project, '.claude/skills/bento-abas');
    expect(await fs.readFile(path.join(dir, 'SKILL.md'), 'utf-8')).toContain('name: bento-abas');
    expect(JSON.parse(await fs.readFile(path.join(dir, SKILL_MARKER_FILE), 'utf-8'))).toMatchObject({ managedBy: 'bento', version: skill.version, hash: skill.hash });
    expect(await adapter.inspect(project, 'bento-abas')).toEqual({ exists: true, marker: { version: skill.version, hash: skill.hash }, hash: skill.hash });
    expect(git(project, 'status', '--porcelain')).toBe('');
    expect(await fs.readFile(path.join(project, '.git/info/exclude'), 'utf-8')).toContain('/.claude/skills/bento-abas\n');
    expect((await fs.readdir(path.join(project, '.claude'))).sort()).toEqual(['skills']);

    await adapter.remove(project, 'bento-abas');
    expect(await adapter.inspect(project, 'bento-abas')).toEqual({ exists: false, marker: null, hash: null });
    expect(await fs.readFile(path.join(project, '.git/info/exclude'), 'utf-8')).not.toContain('bento-abas');
  });

  it('editar à mão muda o hash e a marca continua a do Bento', async () => {
    const project = await repo('proj');
    const { adapter, skill } = await setup();
    await adapter.install(project, skill);
    await fs.appendFile(path.join(project, '.claude/skills/bento-abas/SKILL.md'), '\nminha regra\n');
    const state = await adapter.inspect(project, 'bento-abas');
    expect(state.marker?.hash).toBe(skill.hash);
    expect(state.hash).not.toBe(skill.hash);
  });

  it('pasta com o mesmo nome sem a marca nunca é sobrescrita nem apagada', async () => {
    const project = await repo('proj');
    const { adapter, skill } = await setup();
    const dir = path.join(project, '.claude/skills/bento-abas');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'SKILL.md'), 'minha');
    await expect(adapter.install(project, skill)).rejects.toThrow(/não é do Bento/);
    await expect(adapter.remove(project, 'bento-abas')).rejects.toThrow(/marca do Bento/);
    expect(await fs.readFile(path.join(dir, 'SKILL.md'), 'utf-8')).toBe('minha');
  });

  it('recusa .claude que aponta para fora do projeto e nome com ..', async () => {
    const project = await repo('proj');
    const outside = path.join(tmp, 'fora');
    await fs.mkdir(outside);
    await fs.symlink(outside, path.join(project, '.claude'), 'junction');
    const { adapter, skill } = await setup();
    await expect(adapter.install(project, skill)).rejects.toThrow(/fora do projeto/);
    expect(await fs.readdir(outside)).toEqual([]);
    await expect(adapter.inspect(project, '../bento-abas')).rejects.toThrow(/inválido/);
  });

  it('pasta mãe sem git: instala sem exclude; worktree que já existia ganha o link de .claude/skills', async () => {
    const parent = path.join(tmp, 'mae');
    await fs.mkdir(parent);
    const child = await repo('mae/backend');
    const { adapter, skill } = await setup();
    await adapter.install(parent, skill);
    expect(await fs.readFile(path.join(parent, '.claude/skills/bento-abas/SKILL.md'), 'utf-8')).toContain('bento-abas');
    expect(git(child, 'status', '--porcelain')).toBe('');

    const project = await repo('proj');
    git(project, 'worktree', 'add', '-q', '-b', 'tarefa', path.join(project, 'worktrees/tarefa'));
    await adapter.install(project, skill);
    const worktree = path.join(project, 'worktrees/tarefa');
    await adapter.linkInto(project, [project, worktree]);
    expect(await fs.readFile(path.join(worktree, '.claude/skills/bento-abas/SKILL.md'), 'utf-8')).toContain('bento-abas');
    expect(git(worktree, 'status', '--porcelain')).toBe('');
  });
});
