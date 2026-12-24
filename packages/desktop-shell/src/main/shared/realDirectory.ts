import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Pasta de verdade por trás de um link, `subst` ou nome curto (`C:\USUARI~1`). O git sempre responde
 * com ela; compare as duas pontas por aqui. Pasta que não existe volta como foi escrita.
 */
export function realDirectory(directory: string): Promise<string> {
  return fs.realpath(directory).catch(() => path.resolve(directory));
}
