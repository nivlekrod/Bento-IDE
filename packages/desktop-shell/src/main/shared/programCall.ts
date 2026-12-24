import { type ProgramCall } from '@bento/core-domain';

/** Quem instalou o script foi o npm, então o Node está no PATH; não é um script do Bento (R39). */
const INSTALLED_NODE = 'node';

/** Como abrir, sem shell, o que o `ProgramLookup` achou: script do Node vai pelo Node. */
export function programCall(file: string, args: ReadonlyArray<string>): ProgramCall {
  return /\.[cm]?js$/i.test(file) ? { program: INSTALLED_NODE, args: [file, ...args] } : { program: file, args };
}
