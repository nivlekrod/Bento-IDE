import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { GIT_BINARY, runInside, testGit, windowsOnly } from '@bento/test-support';
import { createWorktreeRemover } from './worktreeRemover';

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento-remover-')));
const remover = createWorktreeRemover('win32', testGit);
let round = 0;
let repo: string;
let shared: string;
let tree: string;

const git = (cwd: string, ...args: string[]) => execFileSync(GIT_BINARY, ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: 'pipe' });
const link = (target: string, at: string) => {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, 'junction');
};
const sharedFiles = () => fs.readdirSync(shared, { recursive: true }).map((name) => String(name).replaceAll('\\', '/')).sort();
const SHARED = ['fundo', 'fundo/dado.txt', 'raiz.txt'];

/** Repositório, uma pasta de fora com arquivos de verdade e uma worktree limpa que ignora os links. */
beforeEach(() => {
  round += 1;
  repo = path.join(base, `r${round}`, 'Repositório São José');
  shared = path.join(base, `r${round}`, 'compartilhada');
  tree = path.join(base, `r${round}`, 'árvore');
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(path.join(shared, 'fundo'), { recursive: true });
  fs.writeFileSync(path.join(shared, 'raiz.txt'), 'x');
  fs.writeFileSync(path.join(shared, 'fundo', 'dado.txt'), 'x');
  git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\ndados\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'i');
  git(repo, 'worktree', 'add', '-q', '-b', 'aba', tree);
});

afterAll(() => fs.promises.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('apagar worktree com junction (regra do Windows)', () => {
  it('link no topo, no fundo, para o repositório e em círculo: a worktree sai e todo alvo fica inteiro', async () => {
    link(shared, path.join(tree, 'dados'));
    link(shared, path.join(tree, 'node_modules', '.pnpm', 'a', 'node_modules', 'b'));
    link(repo, path.join(tree, 'node_modules', 'principal'));
    link(tree, path.join(tree, 'node_modules', 'volta'));
    fs.writeFileSync(path.join(tree, 'node_modules', '.pnpm', 'a', 'real.js'), 'x');

    await remover.removeWorktree(repo, tree, { force: false });

    expect(fs.existsSync(tree)).toBe(false);
    expect(sharedFiles()).toEqual(SHARED);
    expect(git(repo, 'status', '--porcelain')).toBe('');
    expect(git(repo, 'worktree', 'list').trim().split('\n')).toHaveLength(1);
  });

  it('com force, worktree suja também sai sem levar o alvo', async () => {
    link(shared, path.join(tree, 'fora-do-ignore'));
    fs.writeFileSync(path.join(tree, 'novo.txt'), 'x');
    await remover.removeWorktree(repo, tree, { force: true });
    expect(fs.existsSync(tree)).toBe(false);
    expect(sharedFiles()).toEqual(SHARED);
  });

  it('suja sem force, travada ou que não é worktree: recusa antes de desfazer qualquer link', async () => {
    const at = path.join(tree, 'dados');
    link(shared, at);
    fs.writeFileSync(path.join(tree, 'novo.txt'), 'x');
    await expect(remover.removeWorktree(repo, tree, { force: false })).rejects.toThrow('alteração');
    git(repo, 'worktree', 'lock', tree);
    await expect(remover.removeWorktree(repo, tree, { force: true })).rejects.toThrow('travada');
    expect(fs.readFileSync(path.join(at, 'raiz.txt'), 'utf8')).toBe('x');

    link(shared, path.join(repo, 'sub', 'dados'));
    await expect(remover.removeWorktree(repo, path.join(repo, 'sub'), { force: true })).rejects.toThrow('não é uma worktree');
    await expect(remover.removeWorktree(repo, repo, { force: true })).rejects.toThrow('não é uma worktree');
    expect(fs.existsSync(path.join(repo, 'sub', 'dados', 'raiz.txt'))).toBe(true);
  });

  it('pasta solta: some com os links dela, o alvo fica; pasta que não existe não é erro', async () => {
    const loose = path.join(base, `r${round}`, 'solta');
    link(shared, path.join(loose, 'a', 'dados'));
    await remover.removeFolder(loose);
    await remover.removeFolder(loose);
    expect(fs.existsSync(loose)).toBe(false);
    expect(sharedFiles()).toEqual(SHARED);
  });

  it('caminho com mais de 260 letras e arquivo somente leitura também saem', async () => {
    const deep = path.join(tree, 'dados-de-verdade', ...Array.from({ length: 10 }, (_, level) => `pasta com nome comprido ${level}`));
    fs.mkdirSync(deep, { recursive: true });
    fs.writeFileSync(path.join(deep, 'ação.txt'), 'x', { mode: 0o444 });
    expect(path.join(deep, 'ação.txt').length).toBeGreaterThan(260);
    await remover.removeWorktree(repo, tree, { force: true });
    expect(fs.existsSync(tree)).toBe(false);
  });

  it('pasta aberta por um link: sai a worktree de verdade, com o alvo dos links dela inteiro', async () => {
    link(shared, path.join(tree, 'dados'));
    const linked = path.join(base, `r${round}`, 'por-link');
    link(path.dirname(tree), linked);
    await remover.removeWorktree(repo, path.join(linked, path.basename(tree)), { force: false });
    expect(fs.existsSync(tree)).toBe(false);
    expect(sharedFiles()).toEqual(SHARED);
  });
});

windowsOnly('programa rodando dentro da pasta a segura').describe('apagar worktree com um programa dentro', { timeout: 30_000 }, () => {
  it('terminal da aba que ainda está saindo: espera, e a pasta não fica para trás sem dono', async () => {
    link(shared, path.join(tree, 'dados'));
    fs.mkdirSync(path.join(tree, 'src'));
    await runInside(path.join(tree, 'src'), 700);
    await remover.removeWorktree(repo, tree, { force: true });
    expect(fs.existsSync(tree)).toBe(false);
    expect(sharedFiles()).toEqual(SHARED);
    expect(git(repo, 'worktree', 'list').trim().split('\n')).toHaveLength(1);
  });

  it('programa que não sai: o erro diz qual pasta ele está usando', async () => {
    const program = await runInside(tree, 60_000);
    await expect(remover.removeWorktree(repo, tree, { force: true })).rejects.toMatchObject({ stderr: expect.stringContaining(`programa ainda usa ${tree}`) });
    await program.release();
  });
});
