import fs from 'node:fs/promises';
import path from 'node:path';
import { type AutomaticShare } from '../../../../shared/contracts/task-tabs-ipc';
import { type DependencyLinkReport, DIRECTORY_LINK, type SkippedLink } from './SharedDependencyLinker';

/**
 * Configuração do Claude Code que costuma ficar fora do git e precisa existir em TODA worktree
 * (skills e slash commands do projeto). Sempre enviadas, sem o usuário precisar escolher.
 */
export const AUTOMATIC_CLAUDE_PATHS: ReadonlyArray<string> = ['.claude/skills', '.claude/commands'];

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative);
}

async function exists(target: string): Promise<boolean> {
  return fs.lstat(target).then(
    () => true,
    () => false
  );
}

async function symlinkTo(source: string, dest: string, isDirectory: boolean): Promise<void> {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.symlink(await fs.realpath(source), dest, isDirectory ? DIRECTORY_LINK : 'file');
}

interface LinkOutcome {
  readonly linked: ReadonlyArray<string>;
  readonly reason: string | null;
}

/** A worktree já tem a pasta (parte dela versionada): liga só os itens que faltam dentro dela. */
async function linkMissingChildren(source: string, dest: string, relative: string): Promise<LinkOutcome> {
  const linked: string[] = [];
  for (const entry of await fs.readdir(source)) {
    const childDest = path.join(dest, entry);
    if (!(await exists(childDest))) {
      const childStat = await fs.stat(path.join(source, entry));
      await symlinkTo(path.join(source, entry), childDest, childStat.isDirectory());
      linked.push(`${relative}/${entry}`);
    }
  }
  return { linked, reason: linked.length === 0 ? 'já existe na worktree' : null };
}

async function linkOne(rootDir: string, targetDir: string, relative: string): Promise<LinkOutcome> {
  const source = path.resolve(rootDir, relative);
  const dest = path.resolve(targetDir, relative);
  if (!isInside(rootDir, source) || !isInside(targetDir, dest) || relative.split(/[\\/]/)[0] === '.git') {
    return { linked: [], reason: 'caminho fora do projeto' };
  }
  const stat = await fs.stat(source).catch(() => null);
  if (!stat) {
    return { linked: [], reason: 'não existe na raiz' };
  }
  if (!(await exists(dest))) {
    await symlinkTo(source, dest, stat.isDirectory());
    return { linked: [relative], reason: null };
  }
  const destStat = await fs.lstat(dest);
  if (stat.isDirectory() && destStat.isDirectory() && !destStat.isSymbolicLink()) {
    return linkMissingChildren(source, dest, relative);
  }
  return { linked: [], reason: 'já existe na worktree' }; // o que a branch versiona prevalece
}

/**
 * Liga pastas/arquivos da raiz para dentro da worktree por symlink. Nunca sobrescreve nada
 * e uma falha em um item não derruba a criação da aba.
 */
export async function linkProjectSharedPaths(
  rootDir: string,
  targetDir: string,
  relativePaths: ReadonlyArray<string>
): Promise<DependencyLinkReport> {
  const linked: string[] = [];
  const skipped: SkippedLink[] = [];
  for (const relative of new Set(relativePaths)) {
    try {
      const outcome = await linkOne(rootDir, targetDir, relative);
      linked.push(...outcome.linked);
      if (outcome.reason !== null) {
        skipped.push({ name: relative, reason: outcome.reason });
      }
    } catch (error: unknown) {
      skipped.push({ name: relative, reason: error instanceof Error ? error.message : 'erro ao criar link' });
    }
  }
  return { linked, skipped };
}

async function isOwnedLink(dest: string, source: string): Promise<boolean> {
  const stat = await fs.lstat(dest).catch(() => null);
  if (!stat?.isSymbolicLink()) {
    return false; // pasta/arquivo real (versionado ou do usuário): nunca apagar
  }
  const target = path.resolve(path.dirname(dest), await fs.readlink(dest));
  const sourceReal = await fs.realpath(source).catch(() => source);
  return target === source || target === sourceReal;
}

async function removeLink(dest: string): Promise<void> {
  await fs.unlink(dest).catch(() => fs.rm(dest));
}

async function pruneEmptyParents(workspaceDir: string, start: string): Promise<void> {
  let current = start;
  while (isInside(workspaceDir, current)) {
    try {
      await fs.rmdir(current); // só remove se estiver vazia
    } catch {
      return;
    }
    current = path.dirname(current);
  }
}

async function removeOwnedChildren(dest: string, source: string): Promise<number> {
  let removed = 0;
  for (const entry of await fs.readdir(dest).catch(() => [])) {
    if (await isOwnedLink(path.join(dest, entry), path.join(source, entry))) {
      await removeLink(path.join(dest, entry));
      removed += 1;
    }
  }
  return removed;
}

async function unlinkOne(rootDir: string, workspaceDir: string, relative: string): Promise<number> {
  const dest = path.resolve(workspaceDir, relative);
  const source = path.resolve(rootDir, relative);
  if (!isInside(workspaceDir, dest) || !isInside(rootDir, source)) {
    return 0;
  }
  let removed = 0;
  if (await isOwnedLink(dest, source)) {
    await removeLink(dest);
    removed = 1;
  } else if ((await fs.lstat(dest).catch(() => null))?.isDirectory()) {
    removed = await removeOwnedChildren(dest, source);
  }
  await pruneEmptyParents(workspaceDir, path.dirname(dest));
  return removed;
}

/** Remove de cada worktree apenas os symlinks que apontam para a raiz. Retorna quantos saíram. */
export async function unlinkProjectSharedPaths(
  rootDir: string,
  workspaceDirs: ReadonlyArray<string>,
  relativePaths: ReadonlyArray<string>
): Promise<number> {
  let removed = 0;
  for (const workspaceDir of workspaceDirs) {
    for (const relative of relativePaths) {
      removed += await unlinkOne(rootDir, workspaceDir, relative).catch(() => 0);
    }
  }
  return removed;
}

/** O que já vai sozinho para as worktrees e existe neste projeto (para mostrar marcado na tela). */
export async function detectAutomaticShares(rootDir: string): Promise<ReadonlyArray<AutomaticShare>> {
  const result: AutomaticShare[] = [];
  const present = async (name: string): Promise<boolean> =>
    fs.stat(path.join(rootDir, name)).then(
      () => true,
      () => false
    );
  for (const name of ['node_modules', '.venv']) {
    if (await present(name)) {
      result.push({ path: name, mode: 'link', note: 'link, só se o lockfile for igual' });
    }
  }
  const entries = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isFile() && entry.name.startsWith('.env')) {
      result.push({ path: entry.name, mode: 'copy', note: 'cópia' });
    }
  }
  for (const name of AUTOMATIC_CLAUDE_PATHS) {
    if (await present(name)) {
      result.push({ path: name, mode: 'link', note: 'link, sempre disponível no Claude' });
    }
  }
  return result;
}
