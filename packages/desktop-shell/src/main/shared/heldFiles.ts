import fs from 'node:fs/promises';
import { isFileNotFound } from './fsErrors';

/** No Windows, antivírus, indexador, editor ou programa saindo seguram o arquivo (ou a pasta) por um instante. */
const HELD = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']);
const FILE_LIMIT_MS = 700;
/** Uma pasta inteira demora mais a ser solta: o terminal dentro dela ainda está fechando. */
export const FOLDER_LIMIT_MS = 5000;
const LONGEST_WAIT_MS = 500;

/** Repete enquanto alguém segura, esperando o dobro a cada vez; passou do limite, sai com o erro de verdade. */
export async function whileHeld<T>(action: () => Promise<T>, limitMs = FILE_LIMIT_MS): Promise<T> {
  const deadline = Date.now() + limitMs;
  for (let wait = 10; ; wait = Math.min(wait * 2, LONGEST_WAIT_MS)) {
    try {
      return await action();
    } catch (error: unknown) {
      if (!HELD.has((error as NodeJS.ErrnoException).code ?? '') || Date.now() + wait > deadline) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/** Texto do arquivo, ou null se ele não existe. Preso não é o mesmo que ausente: quem regrava apagaria o que havia. */
export async function readIfExists(file: string): Promise<string | null> {
  try {
    return await whileHeld(() => fs.readFile(file, 'utf-8'));
  } catch (error: unknown) {
    if (isFileNotFound(error)) {
      return null;
    }
    throw error;
  }
}

export function renameWithRetry(from: string, to: string, rename: typeof fs.rename = fs.rename): Promise<void> {
  return whileHeld(() => rename(from, to));
}

/** Apaga a pasta inteira, sem seguir link. A repetição é por fora: a do Node multiplica a espera por nível. */
export function removeTree(directory: string): Promise<void> {
  return whileHeld(() => fs.rm(directory, { recursive: true, force: true }), FOLDER_LIMIT_MS);
}
