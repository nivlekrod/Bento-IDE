/**
 * "Trazer para a worktree": quando o caminho do terminal não existe na pasta da aba, mas um arquivo
 * com o mesmo nome está em outra worktree (ou na raiz do repositório), copia para a pasta da aba
 * mantendo o caminho relativo à worktree de origem. Puro: o disco vem pela porta `TerminalFileSystem`.
 */
import { gitWorktreeRoots, joinPath, type ResolveInput, type TerminalFileSystem, writtenPath } from './terminalFileResolution.js';

export interface RescueSource {
  readonly source: string;
  readonly destination: string;
}

function baseName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? '';
}

/** A raiz mais específica que contém o arquivo (a worktree dentro da raiz vence a raiz). */
function owningRoot(file: string, roots: ReadonlyArray<string>): string | undefined {
  return roots.filter((root) => file.startsWith(`${root}/`)).sort((a, b) => b.length - a.length)[0];
}

/** Só caminho que parece arquivo (com extensão) ganha o botão. */
export function looksLikeFile(path: string): boolean {
  return /\.[A-Za-z0-9]+$/.test(path.split(/[\\/]/).pop() ?? '');
}

/** Origens possíveis, da mais recente para a mais antiga; nunca sobrescreve o que já existe na aba. */
export async function findRescueSources(input: ResolveInput, fs: TerminalFileSystem): Promise<RescueSource[]> {
  const name = baseName(writtenPath(input));
  const cwd = joinPath(input.cwd, '.');
  if (!name) {
    return [];
  }
  const roots = [...new Set([...(await gitWorktreeRoots(cwd, fs)), ...input.workspaceRoots].map((root) => joinPath(root, '.')))];
  const found = (await fs.findFiles(name, roots)).filter((file) => baseName(file) === name && !file.startsWith(`${cwd}/`));
  const items: RescueSource[] = [];
  for (const source of [...new Set(found)]) {
    const root = owningRoot(source, roots);
    const destination = root ? joinPath(cwd, source.slice(root.length + 1)) : undefined;
    if (destination && !(await fs.isFile(destination))) {
      items.push({ source, destination });
    }
  }
  const times = await Promise.all(items.map((item) => fs.modifiedAt(item.source)));
  return items.map((item, index) => ({ item, time: times[index] ?? 0 })).sort((a, b) => b.time - a.time).map(({ item }) => item);
}
