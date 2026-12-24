import { uriPath } from './nativePaths.js';

/**
 * Resolve o caminho que o Claude escreve no terminal (Ctrl+click) para arquivos de verdade.
 * Puro: o acesso ao disco vem pela porta `TerminalFileSystem` (no Theia, `FileService` + busca).
 */

export interface TerminalFileSystem {
  isFile(path: string): Promise<boolean>;
  /** Conteúdo de um arquivo de texto, ou undefined se não existe / é pasta. */
  readText(path: string): Promise<string | undefined>;
  /** Nomes dentro da pasta (vazio se não existe). */
  listDirectory(path: string): Promise<string[]>;
  modifiedAt(path: string): Promise<number>;
  /** Arquivos (caminho absoluto) cujo caminho contém `term`, nas pastas dadas. */
  findFiles(term: string, roots: ReadonlyArray<string>): Promise<string[]>;
}

export interface LinkTarget {
  readonly path: string;
  readonly line?: number;
  readonly column?: number;
}

export interface ResolveInput {
  readonly path: string;
  /** Pasta do terminal: a da aba (raiz do projeto ou worktree `bento/...`). */
  readonly cwd: string;
  readonly workspaceRoots: ReadonlyArray<string>;
  readonly home: string;
}

/** `arquivo.ts:12:5`, `arquivo.ts:12`, `arquivo.ts(12,5)` ou só `arquivo.ts`; linha e coluna começam em 1. */
export function parseTerminalLink(text: string): LinkTarget | undefined {
  const match = /^(.+?)(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s?(\d+))?\))?:?$/.exec(text.trim());
  if (!match?.[1]) {
    return undefined;
  }
  const line = match[2] ?? match[4];
  const column = match[3] ?? match[5];
  return {
    path: match[1],
    ...(line ? { line: Number(line) } : {}),
    ...(column ? { column: Number(column) } : {})
  };
}

/** Junta e normaliza (`.` e `..`) caminhos POSIX, sem depender de `node:path` no navegador. */
export function joinPath(base: string, relative: string): string {
  const parts: string[] = [];
  for (const part of `${base}/${relative}`.split('/')) {
    if (part === '..') {
      parts.pop();
    } else if (part && part !== '.') {
      parts.push(part);
    }
  }
  return `/${parts.join('/')}`;
}

/**
 * O caminho escrito no terminal, com `/`. Numa pasta do Windows (`/c:/...`) o Claude também escreve
 * `C:\\x`, `src\\x` e, no Git Bash, `/c/x`. shortcut: caminho de rede (`\\\\servidor\\x`) não abre; ver se alguém usar.
 */
export function writtenPath({ path, cwd }: Pick<ResolveInput, 'path' | 'cwd'>): string {
  if (!/^\/[a-z]:/.test(cwd)) {
    return path;
  }
  return uriPath(path).replaceAll('\\', '/').replace(/^\/([a-zA-Z])\//, (_, drive: string) => `/${drive.toLowerCase()}:/`);
}

function parentOf(path: string): string {
  return joinPath(path, '..');
}

/** O arquivo achado termina exatamente no caminho escrito (não basta conter). */
export function endsWithTerm(filePath: string, term: string): boolean {
  return filePath === term || filePath.endsWith(`/${term}`);
}

/** A pasta `.git` do repositório principal, vista de uma worktree (arquivo `.git` com `gitdir:`) ou da raiz. */
async function mainGitDir(cwd: string, fs: TerminalFileSystem): Promise<string> {
  const dotGit = await fs.readText(joinPath(cwd, '.git'));
  const pointer = dotGit ? /^gitdir:\s*(.+)$/m.exec(dotGit)?.[1]?.trim() : undefined;
  // `<repo>/.git/worktrees/<nome>` → `<repo>/.git`
  return pointer ? parentOf(parentOf(uriPath(pointer))) : joinPath(cwd, '.git');
}

/**
 * Todas as worktrees git do repositório da aba, inclusive as que o próprio Claude cria fora da
 * pasta do projeto (ex.: `boss2.0-wt/<tarefa>`): o Claude escreve caminhos relativos a elas.
 */
export async function gitWorktreeRoots(cwd: string, fs: TerminalFileSystem): Promise<string[]> {
  const gitDir = await mainGitDir(cwd, fs);
  const names = await fs.listDirectory(`${gitDir}/worktrees`);
  const roots = await Promise.all(
    names.map(async (name) => (await fs.readText(`${gitDir}/worktrees/${name}/gitdir`))?.trim())
  );
  const worktrees = roots.filter((root): root is string => !!root).map((root) => parentOf(uriPath(root)));
  return [parentOf(gitDir), ...worktrees];
}

async function newestFirst(paths: ReadonlyArray<string>, fs: TerminalFileSystem): Promise<string[]> {
  const unique = [...new Set(paths)];
  const times = await Promise.all(unique.map((path) => fs.modifiedAt(path)));
  return unique.map((path, index) => ({ path, time: times[index] ?? 0 })).sort((a, b) => b.time - a.time).map((item) => item.path);
}

async function firstExisting(paths: ReadonlyArray<string>, fs: TerminalFileSystem): Promise<string | undefined> {
  for (const path of paths) {
    if (await fs.isFile(path)) {
      return path;
    }
  }
  return undefined;
}

async function search(term: string, roots: ReadonlyArray<string>, fs: TerminalFileSystem): Promise<string[]> {
  if (roots.length === 0) {
    return [];
  }
  const found = await fs.findFiles(term, roots);
  return newestFirst(found.filter((file) => endsWithTerm(file, term)), fs);
}

/**
 * Candidatos, do mais recente para o mais antigo (vazio = não existe):
 * 1. absoluto ou `~/`: só ele;
 * 2. relativo à pasta da aba e às raízes do workspace, direto no disco;
 * 3. busca pelo fim do caminho nessas pastas (Claude escreveu relativo a uma subpasta, ex.: `backend/`);
 * 4. a mesma busca nas outras worktrees git do repositório.
 */
export async function resolveTerminalFile(input: ResolveInput, fs: TerminalFileSystem): Promise<string[]> {
  const { cwd, workspaceRoots } = input;
  const path = writtenPath(input);
  if (path.startsWith('/') || path.startsWith('~/')) {
    const absolute = path.startsWith('~/') ? joinPath(input.home, path.slice(2)) : joinPath('/', path);
    return (await fs.isFile(absolute)) ? [absolute] : [];
  }
  const bases = [...new Set([cwd, ...workspaceRoots].map((base) => joinPath(base, '.')))];
  const direct = await firstExisting(bases.map((base) => joinPath(base, path)), fs);
  if (direct) {
    return [direct];
  }
  const term = path.replace(/^(\.\.?\/)+/, '');
  const near = await search(term, bases, fs);
  if (near.length > 0) {
    return near;
  }
  const worktrees = (await gitWorktreeRoots(joinPath(cwd, '.'), fs)).filter((root) => !bases.includes(root));
  return search(term, worktrees, fs);
}
