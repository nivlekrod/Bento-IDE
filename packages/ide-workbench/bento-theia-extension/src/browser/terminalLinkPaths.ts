import { isNativeAbsolute } from './nativePaths.js';

/** Tira `./`, `../` iniciais e barras finais; recusa caminhos absolutos ou com `..`. */
export function normalizeRelativeTerm(raw: string): string | undefined {
  const term = raw.replace(/^(\.+[\\/])+/, '').replace(/\/+$/, '');
  if (!term || isNativeAbsolute(term) || term.startsWith('~') || term.split('/').includes('..')) {
    return undefined;
  }
  return term;
}

/** Dado o caminho de um arquivo, devolve a pasta que termina em `term`, se houver. */
export function directoryEndingWith(filePath: string, term: string): string | undefined {
  const marker = `/${term}/`;
  const index = filePath.lastIndexOf(marker);
  return index < 0 ? undefined : filePath.slice(0, index + marker.length - 1);
}

export interface BareFileName {
  readonly startIndex: number;
  /** Nome com `:linha:coluna`, se houver (`Modal.spec.ts:12`). */
  readonly text: string;
}

/**
 * Nomes de arquivo sem pasta que o Claude escreve (`Write(Modal.spec.ts)`, `README.md:12`): a regra
 * do Theia só pega caminho com `/`. Fica de fora o que faz parte de caminho, URL ou e-mail, e o que
 * não tem extensão com letra (`v1.2`). Quem chama confirma no disco antes de virar link.
 */
export function bareFileNames(line: string): BareFileName[] {
  const pattern = /(?<![\w./\\~:@%-])[\w][\w.-]*\.[A-Za-z][A-Za-z0-9]{0,9}(?::\d+(?::\d+)?)?(?![\w/\\@%-])/g;
  return [...line.matchAll(pattern)].map((match) => ({ startIndex: match.index ?? 0, text: match[0] }));
}
