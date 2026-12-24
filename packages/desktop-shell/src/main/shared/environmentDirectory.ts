import fs from 'node:fs/promises';
import path from 'node:path';
import { type SharedFiles } from './sharedFiles';

/** Marca da pasta de ambiente: só pasta com ela é apagada pelo Bento dentro da pasta vinculada. */
export const ENVIRONMENT_MARKER = '.bento-ambiente';
const ENVIRONMENTS_FOLDER = 'worktrees';
const MAX_LEVELS = 8;

export function environmentDirectoryOf(projectRootPath: string, environmentSlug: string): string {
  return path.join(projectRootPath, ENVIRONMENTS_FOLDER, environmentSlug);
}

export function isInsideEnvironmentsFolder(relativePath: string): boolean {
  return relativePath.split(path.sep)[0] === ENVIRONMENTS_FOLDER;
}

export async function createEnvironmentDirectory(directory: string, environmentSlug: string): Promise<void> {
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, ENVIRONMENT_MARKER), `${JSON.stringify({ environment: environmentSlug })}\n`);
}

async function isFile(target: string): Promise<boolean> {
  const stat = await fs.lstat(target).catch(() => null);
  return stat?.isFile() ?? false;
}

/** Pasta do próprio ambiente (`<pasta>/worktrees/<ambiente>` com a marca) → a pasta vinculada; senão null. */
export async function linkedFolderOfEnvironment(directory: string): Promise<string | null> {
  const resolved = path.resolve(directory);
  const isEnvironment = path.basename(path.dirname(resolved)) === ENVIRONMENTS_FOLDER;
  return isEnvironment && (await isFile(path.join(resolved, ENVIRONMENT_MARKER))) ? path.dirname(path.dirname(resolved)) : null;
}

/** Pasta de ambiente acima de `directory` (com a marca, dentro de `<pasta>/worktrees/`); null se não houver. */
export async function findEnvironmentRoot(directory: string): Promise<string | null> {
  let current = path.dirname(path.resolve(directory));
  for (let level = 0; level < MAX_LEVELS; level += 1) {
    const isEnvironment = path.basename(path.dirname(current)) === ENVIRONMENTS_FOLDER;
    if (isEnvironment && (await isFile(path.join(current, ENVIRONMENT_MARKER)))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
  return null;
}

/** Só marca, links, arquivos que ainda são os da pasta vinculada (`source`) e pastas só com isso: nada do usuário. */
async function onlyBentoLeftovers(files: SharedFiles, directory: string, source: string): Promise<boolean> {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => null);
  if (!entries) {
    return false;
  }
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    const original = path.join(source, entry.name);
    const disposable =
      entry.isSymbolicLink() ||
      (entry.isFile() && (entry.name === ENVIRONMENT_MARKER || (await files.isShared(target, original)))) ||
      (entry.isDirectory() && (await onlyBentoLeftovers(files, target, original)));
    if (!disposable) {
      return false;
    }
  }
  return true;
}

/** Apaga a pasta do ambiente quando já não tem worktree nem arquivo de verdade; links saem sem seguir o alvo. */
export async function removeEnvironmentIfEmpty(files: SharedFiles, environmentDirectory: string): Promise<boolean> {
  const linkedFolder = path.dirname(path.dirname(environmentDirectory));
  if (!(await onlyBentoLeftovers(files, environmentDirectory, linkedFolder))) {
    return false;
  }
  await fs.rm(environmentDirectory, { recursive: true, force: true });
  return true;
}

/** Worktrees dentro da pasta do ambiente (caminhos relativos, com `/`); vazio se não for ambiente. */
export async function listEnvironmentCheckouts(environmentDirectory: string): Promise<ReadonlyArray<string>> {
  if (!(await isFile(path.join(environmentDirectory, ENVIRONMENT_MARKER)))) {
    return [];
  }
  const found: string[] = [];
  let pending: string[] = [''];
  for (let level = 0; level < MAX_LEVELS && pending.length > 0; level += 1) {
    const next: string[] = [];
    for (const relative of pending) {
      const entries = await fs.readdir(path.join(environmentDirectory, relative), { withFileTypes: true }).catch(() => []);
      const isCheckout = entries.some((entry) => entry.name === '.git' && entry.isFile());
      if (isCheckout && relative) {
        found.push(relative.split(path.sep).join('/'));
      } else {
        next.push(...entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(relative, entry.name)));
      }
    }
    pending = next;
  }
  return found.sort();
}
