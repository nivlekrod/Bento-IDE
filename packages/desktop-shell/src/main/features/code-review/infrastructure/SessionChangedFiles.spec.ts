import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { GIT_BINARY, testGit } from '@bento/test-support';
import { SessionChangedFilesScanner } from './SessionChangedFiles';

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];
const git = (dir: string, ...args: string[]) => execFileAsync(GIT_BINARY, ['-C', dir, ...args]);
const OLD_DATES = { GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z', GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z' };

/**
 * Pasta vinculada `FLAKE/` (fora de git, com `CLAUDE.md`), repositório `repos/back` e três
 * worktrees dele: as abas `aba-1` e `aba-2` e a `FL-1` (branch `fix/FL-1`) que o Claude criou.
 */
async function project() {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bento-session-files-')));
  tempDirs.push(base);
  const linked = path.join(base, 'FLAKE');
  const repo = path.join(linked, 'repos', 'back');
  await fs.mkdir(repo, { recursive: true });
  await fs.writeFile(path.join(linked, 'CLAUDE.md'), '# raiz\n');
  await fs.writeFile(path.join(repo, 'a.ts'), 'const a = 1;\n');
  await git(repo, 'init', '-q', '-b', 'main');
  await git(repo, 'config', 'user.email', 'dev@bento.local');
  await git(repo, 'config', 'user.name', 'Bento Dev');
  await git(repo, 'add', '.');
  await execFileAsync(GIT_BINARY, ['-C', repo, 'commit', '-q', '-m', 'init'], { env: { ...process.env, ...OLD_DATES } });
  const worktree = async (name: string, branch: string) => {
    const dir = path.join(linked, 'worktrees', name);
    await git(repo, 'worktree', 'add', '-q', '-b', branch, dir);
    return dir;
  };
  return { base, linked, repo, tab1: await worktree('aba-1', 'bento/aba-1'), tab2: await worktree('aba-2', 'bento/aba-2'), fl1: await worktree('FL-1', 'fix/FL-1') };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

describe('SessionChangedFilesScanner (git de verdade)', () => {
  it('worktree gravada na aba (create_worktree) entra inteira, com o caminho a partir da aba', async () => {
    const { linked, fl1 } = await project();
    await fs.writeFile(path.join(fl1, 'a.ts'), 'const a = 3;\n');
    const scanner = new SessionChangedFilesScanner(testGit);
    const files = await scanner.scan({ workspaceDirectory: linked, projectDirectory: linked, claimed: new Map(), tabCheckouts: [fl1] });
    expect(files).toEqual([{ path: path.join(fl1, 'a.ts'), label: 'worktrees/FL-1/a.ts', group: '', status: 'modified' }]);
    // Sem a worktree gravada (outra aba na mesma pasta), nada dela aparece.
    expect(await scanner.scan({ workspaceDirectory: linked, projectDirectory: linked, claimed: new Map() })).toEqual([]);
  });

  it('lista o diff da pasta da aba, mais recente primeiro, com caminho absoluto', async () => {
    const { linked, tab1 } = await project();
    await fs.writeFile(path.join(tab1, 'a.ts'), 'const a = 2;\n');
    await fs.mkdir(path.join(tab1, 'src'));
    await fs.writeFile(path.join(tab1, 'src', 'novo.ts'), 'export {};\n');
    const older = new Date(Date.now() - 60_000);
    await fs.utimes(path.join(tab1, 'a.ts'), older, older);

    const files = await new SessionChangedFilesScanner(testGit).scan({ workspaceDirectory: tab1, projectDirectory: linked, claimed: new Map() });

    expect(files).toEqual([
      { path: path.join(tab1, 'src', 'novo.ts'), label: 'src/novo.ts', group: '', status: 'created' },
      { path: path.join(tab1, 'a.ts'), label: 'a.ts', group: '', status: 'modified' }
    ]);
  });

  it('worktree de outra branch citada pelo Claude da aba: pendentes e commitados; a outra aba não vê', async () => {
    const { linked, tab1, tab2, fl1 } = await project();
    const citedAt = Date.now() - 1000;
    await fs.writeFile(path.join(fl1, 'tasks.py'), 'x = 1\n');
    await git(fl1, 'add', '.');
    await git(fl1, 'commit', '-q', '-m', 'fix');
    await fs.writeFile(path.join(fl1, 'a.ts'), 'const a = 9;\n');
    const scanner = new SessionChangedFilesScanner(testGit);

    const mine = await scanner.scan({ workspaceDirectory: tab1, projectDirectory: linked, claimed: new Map([[fl1, citedAt]]) });
    const other = await new SessionChangedFilesScanner(testGit).scan({ workspaceDirectory: tab2, projectDirectory: linked, claimed: new Map() });

    expect(mine).toEqual(
      expect.arrayContaining([
        { path: path.join(fl1, 'a.ts'), label: 'a.ts', group: 'worktrees/FL-1 · fix/FL-1', status: 'modified' },
        { path: path.join(fl1, 'tasks.py'), label: 'tasks.py', group: 'worktrees/FL-1 · fix/FL-1', status: 'committed' }
      ])
    );
    expect(mine).toHaveLength(2);
    expect(other).toEqual([]);
  });

  it('commitado com acento e com espaço no começo do nome aparece com o nome certo', async () => {
    const { linked, tab1, fl1 } = await project();
    const citedAt = Date.now() - 1000;
    const names = ['ação/relatório é.md', ' rascunho.md'];
    await fs.mkdir(path.join(fl1, 'ação'));
    await Promise.all(names.map((name) => fs.writeFile(path.join(fl1, name), 'x\r\n')));
    await git(fl1, 'add', '.');
    await git(fl1, 'commit', '-q', '-m', 'acentos');
    const files = await new SessionChangedFilesScanner(testGit).scan({ workspaceDirectory: tab1, projectDirectory: linked, claimed: new Map([[fl1, citedAt]]) });
    expect(files.map((file) => [file.label, file.status]).sort()).toEqual(names.map((name) => [name, 'committed']).sort());
  });

  it('commit de outra pessoa (ex.: veio por merge da base) não conta como do Claude', async () => {
    const { linked, tab1, fl1 } = await project();
    await fs.writeFile(path.join(fl1, 'colega.py'), 'x = 1\n');
    await git(fl1, 'add', '.');
    await git(fl1, '-c', 'user.email=colega@x', '-c', 'user.name=Colega', 'commit', '-q', '-m', 'colega');

    const files = await new SessionChangedFilesScanner(testGit).scan({ workspaceDirectory: tab1, projectDirectory: linked, claimed: new Map([[fl1, Date.now()]]) });

    expect(files).toEqual([]);
  });

  it('só ler a worktree não põe nada na lista: alteração pendente antiga fica de fora', async () => {
    const { linked, tab1, fl1 } = await project();
    await fs.writeFile(path.join(fl1, 'a.ts'), 'const a = 8;\n');
    const old = new Date(Date.now() - 3_600_000);
    await fs.utimes(path.join(fl1, 'a.ts'), old, old);

    const files = await new SessionChangedFilesScanner(testGit).scan({ workspaceDirectory: tab1, projectDirectory: linked, claimed: new Map([[fl1, Date.now()]]) });

    expect(files).toEqual([]);
  });

  it('commit anterior à primeira citação (com folga de 1 min) não entra', async () => {
    const { linked, tab1, fl1 } = await project();
    await fs.writeFile(path.join(fl1, 'velho.py'), 'x = 1\n');
    await git(fl1, 'add', '.');
    await execFileAsync(GIT_BINARY, ['-C', fl1, 'commit', '-q', '-m', 'velho'], { env: { ...process.env, ...OLD_DATES } });

    const files = await new SessionChangedFilesScanner(testGit).scan({ workspaceDirectory: tab1, projectDirectory: linked, claimed: new Map([[fl1, Date.now()]]) });

    expect(files).toEqual([]);
  });

  it('fora de git: só arquivo citado e alterado na sessão, e só dentro da pasta vinculada', async () => {
    const { base, linked, tab1 } = await project();
    await fs.writeFile(path.join(base, 'fora.txt'), 'x');
    await fs.writeFile(path.join(linked, 'lido.md'), 'x');
    const old = new Date(Date.now() - 3_600_000);
    await fs.utimes(path.join(linked, 'lido.md'), old, old);
    const now = Date.now() - 1000;
    const claimed = new Map([
      [path.join(linked, 'CLAUDE.md'), now - 120_000],
      [path.join(linked, 'lido.md'), now],
      [path.join(base, 'fora.txt'), now],
      [path.join(tab1, 'a.ts'), now]
    ]);

    const files = await new SessionChangedFilesScanner(testGit).scan({ workspaceDirectory: tab1, projectDirectory: linked, claimed });

    expect(files).toEqual([{ path: path.join(linked, 'CLAUDE.md'), label: 'CLAUDE.md', group: 'fora de git', status: 'modified' }]);
  });

  it('worktree do mesmo repositório fora da pasta vinculada entra; repositório alheio não', async () => {
    const { base, linked, repo, tab1 } = await project();
    const sibling = path.join(base, 'back-wt', 'tarefa');
    await git(repo, 'worktree', 'add', '-q', '-b', 'tarefa', sibling);
    await fs.writeFile(path.join(sibling, 'a.ts'), 'const a = 7;\n');
    const alien = path.join(base, 'alheio');
    await fs.mkdir(alien);
    await git(alien, 'init', '-q');
    await fs.writeFile(path.join(alien, 'b.ts'), 'x');
    const now = Date.now();

    const files = await new SessionChangedFilesScanner(testGit).scan({
      workspaceDirectory: tab1,
      projectDirectory: linked,
      claimed: new Map([[sibling, now], [alien, now]])
    });

    expect(files).toEqual([{ path: path.join(sibling, 'a.ts'), label: 'a.ts', group: 'tarefa · tarefa', status: 'modified' }]);
  });

  it('fora da aba é relido no máximo a cada 10 s, mas citação nova vale na hora', async () => {
    const { linked, tab1, fl1, tab2 } = await project();
    let now = Date.now();
    const scanner = new SessionChangedFilesScanner(testGit, () => now);
    const claimed = new Map([[fl1, now]]);
    const scope = { workspaceDirectory: tab1, projectDirectory: linked, claimed };
    expect(await scanner.scan(scope)).toEqual([]);

    await fs.writeFile(path.join(fl1, 'a.ts'), 'const a = 6;\n');
    now += 5_000;
    expect(await scanner.scan(scope)).toEqual([]);
    now += 6_000;
    expect((await scanner.scan(scope)).map((file) => file.label)).toEqual(['a.ts']);

    await fs.writeFile(path.join(tab2, 'b.ts'), 'x');
    claimed.set(tab2, now);
    expect((await scanner.scan(scope)).map((file) => file.label).sort()).toEqual(['a.ts', 'b.ts']);
  });
});
