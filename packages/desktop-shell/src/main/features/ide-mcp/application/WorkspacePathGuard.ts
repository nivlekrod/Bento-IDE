import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isWindowsPathHazard, sameDirectory } from '@bento/core-domain';

export class PathOutsideWorkspaceError extends Error {
  public constructor() {
    super('Caminho fora da pasta de trabalho da aba.');
  }
}

async function realpathOfExistingPart(target: string): Promise<string> {
  let current = target;
  const rest: string[] = [];
  for (;;) {
    try {
      const real = await fs.realpath(current);
      return path.join(real, ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) {
        return target;
      }
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function assertUsable(root: string, input: string): void {
  if (input.length === 0 || input.includes('\0') || isWindowsPathHazard(root, input)) {
    throw new PathOutsideWorkspaceError();
  }
}

async function insideAny(roots: ReadonlyArray<string>, resolved: string): Promise<boolean> {
  const realRoots = await Promise.all(roots.map((root) => fs.realpath(root).catch(() => null)));
  return realRoots.some((root) => root !== null && isInside(root, resolved));
}

/**
 * Aba aberta por um link (junction, `subst`, nome curto): o arquivo dela sai escrito como a aba, que é
 * como o editor e a árvore o conhecem. Fora da aba fica o caminho real.
 */
function asWrittenInTab(tabRoot: string, realTabRoot: string, resolved: string): string {
  return sameDirectory(tabRoot, realTabRoot) || !isInside(realTabRoot, resolved) ? resolved : path.join(tabRoot, path.relative(realTabRoot, resolved));
}

/** `moreRoots` só é consultado quando o caminho não cai nas primeiras (evita `git` a cada chamada). */
async function resolveInside(
  roots: ReadonlyArray<string>,
  tabRoot: string,
  input: string,
  moreRoots?: () => Promise<ReadonlyArray<string>>
): Promise<string> {
  assertUsable(tabRoot, input);
  const realTabRoot = await fs.realpath(tabRoot);
  const resolved = await realpathOfExistingPart(path.resolve(realTabRoot, input));
  if ((await insideAny(roots, resolved)) || (moreRoots && (await insideAny(await moreRoots(), resolved)))) {
    return asWrittenInTab(tabRoot, realTabRoot, resolved);
  }
  throw new PathOutsideWorkspaceError();
}

/** Caminho absoluto real de `input` (relativo parte da aba), sem checar a pasta: para a cópia só leitura. */
export async function resolveAnywhere(tabRoot: string, input: string): Promise<string> {
  assertUsable(tabRoot, input);
  return realpathOfExistingPart(path.resolve(await fs.realpath(tabRoot), input));
}

/**
 * Resolve `input` (absoluto ou relativo) e só aceita o resultado se ficar dentro de `root`,
 * mesmo depois de seguir links simbólicos. Nunca devolve caminho fora da pasta da aba.
 */
export async function resolveInsideWorkspace(root: string, input: string): Promise<string> {
  return resolveInside([root], root, input);
}

/**
 * Só para ver (abrir, destacar): relativo parte da pasta da aba, mas aceita também a pasta
 * vinculada ao projeto (worktrees vizinhas, raiz) e as worktrees do projeto que ficam fora dela
 * (`projectWorktrees`, do `git worktree list`). Fora disso, recusa.
 */
export async function resolveForViewing(
  tabRoot: string,
  projectRoot: string,
  input: string,
  projectWorktrees?: () => Promise<ReadonlyArray<string>>
): Promise<string> {
  return resolveInside([tabRoot, projectRoot], tabRoot, input, projectWorktrees);
}

/** Caminho relativo à pasta da aba (com `/` em qualquer sistema), ou null se o arquivo está fora dela. */
export function toWorkspaceRelative(root: string, absolutePath: string): string | null {
  return isInside(root, absolutePath) ? path.relative(root, absolutePath).split(path.sep).join('/') || '.' : null;
}
