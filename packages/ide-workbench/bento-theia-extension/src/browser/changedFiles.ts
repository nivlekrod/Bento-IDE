import { isNativeAbsolute } from './nativePaths.js';

/** Lista "Modificados" do Code: o que o main manda (`window.bentoChangedFiles`) e o que abrir sozinho. */

export interface ChangedFile {
  /** Caminho absoluto. */
  readonly path: string;
  /** Caminho mostrado (relativo à pasta da aba ou à worktree). */
  readonly label: string;
  /** Vazio = pasta da aba; senão worktree de fora e branch ("worktrees/FL-1 · fix/x") ou "fora de git". */
  readonly group: string;
  /** `committed`: fora da aba, já commitado pelo Claude dela na branch daquela worktree. */
  readonly status: 'created' | 'modified' | 'deleted' | 'committed';
}

export interface ChangedFileGroup {
  readonly name: string;
  readonly files: ReadonlyArray<ChangedFile>;
}

/** No máximo isto abre sozinho de uma vez (um gerador de código não enche o editor de abas). */
export const AUTO_OPEN_LIMIT = 5;

const NOT_TEXT = /\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|tar|tgz|7z|rar|mp3|mp4|mov|woff2?|ttf|otf|eot|jar|class|so|dll|exe|bin|sqlite|db|lockb)$/i;

/**
 * Arquivos que entraram na lista desde a anterior e devem abrir sozinhos no editor.
 * A primeira lista (`previous` null) só vira referência: abrir a aba não despeja tudo no editor.
 * Apagados e binários não abrem (commitado abre: o Claude da aba acabou de mexer nele).
 */
export function filesToAutoOpen(previous: ReadonlySet<string> | null, files: ReadonlyArray<ChangedFile>): string[] {
  if (!previous) {
    return [];
  }
  return files
    .filter((file) => !previous.has(file.path) && file.status !== 'deleted' && !NOT_TEXT.test(file.path))
    .slice(0, AUTO_OPEN_LIMIT)
    .map((file) => file.path);
}

/** Pasta da aba primeiro; depois as worktrees de fora, na ordem em que vieram. */
export function groupChangedFiles(files: ReadonlyArray<ChangedFile>): ChangedFileGroup[] {
  const groups = new Map<string, ChangedFile[]>([['', []]]);
  for (const file of files) {
    const list = groups.get(file.group) ?? [];
    list.push(file);
    groups.set(file.group, list);
  }
  return [...groups].filter(([, list]) => list.length > 0).map(([name, list]) => ({ name, files: list }));
}

/** Aceita só o formato esperado (vem de outro processo). */
export function isChangedFileList(value: unknown): value is ChangedFile[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as ChangedFile).path === 'string' &&
        isNativeAbsolute((item as ChangedFile).path) &&
        typeof (item as ChangedFile).label === 'string' &&
        typeof (item as ChangedFile).group === 'string' &&
        ['created', 'modified', 'deleted', 'committed'].includes((item as ChangedFile).status)
    )
  );
}
