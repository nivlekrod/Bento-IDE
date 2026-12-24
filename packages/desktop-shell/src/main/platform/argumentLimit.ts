/**
 * Maior texto (em bytes) que cabe num argumento, com folga para os outros: o Windows aceita 32.767
 * caracteres na linha inteira, e cada aspa conta duas vezes; o Linux, 128 KB por argumento.
 */
export function argumentLimit(platform: NodeJS.Platform): number {
  return platform === 'win32' ? 14_000 : 120_000;
}
