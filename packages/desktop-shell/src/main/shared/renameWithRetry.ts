import fs from 'node:fs/promises';

/** No Windows, antivírus, indexador ou editor com o arquivo aberto barram a troca por um instante. */
const HELD = new Set(['EBUSY', 'EPERM', 'EACCES']);
const WAITS_MS = [10, 20, 40, 80, 160, 320];

/** `rename` que espera quem estiver segurando o arquivo; presa o tempo todo (0,6 s), sai com o erro. */
export async function renameWithRetry(from: string, to: string, rename: typeof fs.rename = fs.rename): Promise<void> {
  for (const wait of WAITS_MS) {
    try {
      return await rename(from, to);
    } catch (error: unknown) {
      if (!HELD.has((error as NodeJS.ErrnoException).code ?? '')) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return rename(from, to);
}
