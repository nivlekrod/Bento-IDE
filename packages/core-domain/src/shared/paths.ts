/**
 * Regra de caminho por formato do texto, sem perguntar o sistema: `C:\`, `C:/` e `\\servidor\pasta`
 * são Windows (caixa não importa, `/` e `\` são iguais); o resto é POSIX e fica como sempre foi.
 * O valor guardado é o nativo; para comparar, use a chave (`pathKey`) ou as funções abaixo.
 */
const DRIVE = /^[a-zA-Z]:[\\/]/;
const NETWORK = /^\\\\[^\\/?.]+[\\/]+[^\\/]+/;
const DRIVE_ROOT = /^[A-Z]:\\$/;

/** `\\?\C:\x` e `\\?\UNC\servidor\x` são só outra escrita (caminho longo) de `C:\x` e `\\servidor\x`. */
function withoutLongPrefix(raw: string): string {
  return raw.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\(?=[a-zA-Z]:)/, '');
}

export function isWindowsPath(value: string): boolean {
  return DRIVE.test(value) || NETWORK.test(value);
}

export function isAbsolutePath(raw: string): boolean {
  return raw.startsWith('/') || isWindowsPath(withoutLongPrefix(raw));
}

/** Forma nativa, sem barra no fim: `c:/a//b/` vira `C:\a\b`; POSIX só perde a barra do fim. */
export function normalizeDirectory(raw: string): string {
  const value = withoutLongPrefix(raw);
  if (!isWindowsPath(value)) {
    return value.length > 1 ? value.replace(/(?!^)\/+$/, '') : value;
  }
  const prefix = DRIVE.test(value) ? `${value.charAt(0).toUpperCase()}:\\` : '\\\\';
  const parts = value.slice(prefix === '\\\\' ? 2 : 3).split(/[\\/]+/).filter((part) => part.length > 0);
  return `${prefix}${parts.join('\\')}`;
}

/** Mesma pasta, mesma chave: com `/` e, no Windows, sem diferença de caixa. Só para comparar. */
export function pathKey(raw: string): string {
  const value = normalizeDirectory(raw);
  return isWindowsPath(value) ? value.replaceAll('\\', '/').toLowerCase() : value;
}

export function sameDirectory(left: string, right: string): boolean {
  return pathKey(left) === pathKey(right);
}

/** A própria pasta também conta. */
export function isInsideDirectory(child: string, parent: string): boolean {
  const [inner, outer] = [pathKey(child), pathKey(parent)];
  return inner === outer || inner.startsWith(outer.endsWith('/') ? outer : `${outer}/`);
}

export function parentOf(directory: string): string {
  const clean = normalizeDirectory(directory);
  if (!isWindowsPath(clean)) {
    return clean.slice(0, Math.max(clean.lastIndexOf('/'), 1));
  }
  const at = clean.lastIndexOf('\\');
  return DRIVE.test(clean) ? clean.slice(0, Math.max(at, 3)) : clean.slice(0, at);
}

/** Último nome do caminho; a raiz devolve ela mesma. */
export function baseName(directory: string): string {
  const clean = normalizeDirectory(directory);
  if (clean === '/' || DRIVE_ROOT.test(clean)) {
    return clean;
  }
  return clean.slice(clean.lastIndexOf(isWindowsPath(clean) ? '\\' : '/') + 1);
}

/** `relative` sempre com `/` (é como fica gravado); o resultado sai na forma da pasta. */
export function joinPath(directory: string, relative: string): string {
  return normalizeDirectory(`${normalizeDirectory(directory)}/${relative}`.replace(/^\/{2,}/, '/'));
}

/** Caminho relativo à pasta vinculada, com `/` ("." para ela mesma); fora dela, o caminho inteiro. */
export function relativeLabel(directory: string, projectRoot: string): string {
  const [inner, root] = [normalizeDirectory(directory), normalizeDirectory(projectRoot)];
  if (sameDirectory(inner, root)) {
    return '.';
  }
  if (!isInsideDirectory(inner, root)) {
    return inner;
  }
  const relative = inner.slice(root.length).replace(/^[\\/]/, '');
  return isWindowsPath(inner) ? relative.replaceAll('\\', '/') : relative;
}
