import fs from 'node:fs/promises';
import path from 'node:path';
import { type AutomaticShare } from '../../../../shared/contracts/task-tabs-ipc';
import { type SharedFiles } from '../../../shared/sharedFiles';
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

async function place(files: SharedFiles, source: string, dest: string): Promise<'linked' | 'copied'> {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const real = await fs.realpath(source);
  if (!(await fs.stat(real)).isDirectory()) {
    return files.share(real, dest);
  }
  await fs.symlink(real, dest, DIRECTORY_LINK);
  return 'linked';
}

export interface SharedPathsReport extends DependencyLinkReport {
  /** Entre os `linked`, os que só deu para copiar: mudança neles não volta para a raiz. */
  readonly copied: ReadonlyArray<string>;
}

interface LinkOutcome {
  readonly linked: ReadonlyArray<string>;
  readonly copied?: ReadonlyArray<string>;
  readonly reason: string | null;
}

/** A worktree já tem a pasta (parte dela versionada): liga só os itens que faltam dentro dela. */
async function linkMissingChildren(files: SharedFiles, source: string, dest: string, relative: string): Promise<LinkOutcome> {
  const linked: string[] = [];
  const copied: string[] = [];
  for (const entry of await fs.readdir(source)) {
    const childDest = path.join(dest, entry);
    if (!(await exists(childDest))) {
      const how = await place(files, path.join(source, entry), childDest);
      linked.push(`${relative}/${entry}`);
      copied.push(...(how === 'copied' ? [`${relative}/${entry}`] : []));
    }
  }
  return { linked, copied, reason: linked.length === 0 ? 'já existe na worktree' : null };
}

async function linkOne(files: SharedFiles, rootDir: string, targetDir: string, relative: string): Promise<LinkOutcome> {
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
    const how = await place(files, source, dest);
    return { linked: [relative], copied: how === 'copied' ? [relative] : [], reason: null };
  }
  const destStat = await fs.lstat(dest);
  if (stat.isDirectory() && destStat.isDirectory() && !destStat.isSymbolicLink()) {
    return linkMissingChildren(files, source, dest, relative);
  }
  return { linked: [], reason: 'já existe na worktree' }; // o que a branch versiona prevalece
}

/**
 * Liga pastas/arquivos da raiz para dentro da worktree. Nunca sobrescreve nada
 * e uma falha em um item não derruba a criação da aba.
 */
export async function linkProjectSharedPaths(
  files: SharedFiles,
  rootDir: string,
  targetDir: string,
  relativePaths: ReadonlyArray<string>
): Promise<SharedPathsReport> {
  const linked: string[] = [];
  const copied: string[] = [];
  const skipped: SkippedLink[] = [];
  for (const relative of new Set(relativePaths)) {
    try {
      const outcome = await linkOne(files, rootDir, targetDir, relative);
      linked.push(...outcome.linked);
      copied.push(...(outcome.copied ?? []));
      if (outcome.reason !== null) {
        skipped.push({ name: relative, reason: outcome.reason });
      }
    } catch (error: unknown) {
      skipped.push({ name: relative, reason: error instanceof Error ? error.message : 'erro ao criar link' });
    }
  }
  return { linked, copied, skipped };
}

/** Aviso para a pessoa sobre o que ficou como cópia; vazio quando tudo foi ligado. */
export function copiedNotices(copied: ReadonlyArray<string>): string[] {
  return copied.map((item) => `${item}: a worktree ficou com uma cópia (outro disco, sem link de arquivo). Mudança em um lado não chega ao outro.`);
}

async function isOwnedLink(files: SharedFiles, dest: string, source: string): Promise<boolean> {
  const stat = await fs.lstat(dest).catch(() => null);
  if (!stat?.isSymbolicLink()) {
    // Pasta/arquivo real (versionado ou do usuário) nunca sai; só o outro nome do arquivo da raiz.
    return stat?.isFile() === true && files.isShared(dest, source);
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

async function removeOwnedChildren(files: SharedFiles, dest: string, source: string): Promise<number> {
  let removed = 0;
  for (const entry of await fs.readdir(dest).catch(() => [])) {
    if (await isOwnedLink(files, path.join(dest, entry), path.join(source, entry))) {
      await removeLink(path.join(dest, entry));
      removed += 1;
    }
  }
  return removed;
}

async function unlinkOne(files: SharedFiles, rootDir: string, workspaceDir: string, relative: string): Promise<number> {
  const dest = path.resolve(workspaceDir, relative);
  const source = path.resolve(rootDir, relative);
  if (!isInside(workspaceDir, dest) || !isInside(rootDir, source)) {
    return 0;
  }
  let removed = 0;
  if (await isOwnedLink(files, dest, source)) {
    await removeLink(dest);
    removed = 1;
  } else if ((await fs.lstat(dest).catch(() => null))?.isDirectory()) {
    removed = await removeOwnedChildren(files, dest, source);
  }
  await pruneEmptyParents(workspaceDir, path.dirname(dest));
  return removed;
}

/** Remove de cada worktree apenas os links para a raiz. Retorna quantos saíram. */
export async function unlinkProjectSharedPaths(
  files: SharedFiles,
  rootDir: string,
  workspaceDirs: ReadonlyArray<string>,
  relativePaths: ReadonlyArray<string>
): Promise<number> {
  let removed = 0;
  for (const workspaceDir of workspaceDirs) {
    for (const relative of relativePaths) {
      removed += await unlinkOne(files, rootDir, workspaceDir, relative).catch(() => 0);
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
