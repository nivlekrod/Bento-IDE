import { CODE_FONT_FAMILY } from './preferenceDefaults.js';

/**
 * Carrega a fonte do código antes de o editor montar. O terminal conta as colunas ao abrir: medido com
 * a fonte reserva do Windows (mais estreita), nascia mais largo que a área e cortava o texto à direita.
 */
export async function loadCodeFont(fonts: Pick<FontFaceSet, 'load'>): Promise<void> {
  await fonts.load(`1em ${CODE_FONT_FAMILY.split(',')[0]}`).catch(() => undefined);
}
