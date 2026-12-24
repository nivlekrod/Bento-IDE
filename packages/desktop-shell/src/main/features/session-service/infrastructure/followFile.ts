import fs from 'node:fs/promises';
import { StringDecoder } from 'node:string_decoder';

const TICK_MS = 200;
const CHUNK_BYTES = 256 * 1024;

/**
 * Mostra um arquivo enquanto ele cresce. Quando `<arquivo>.done` aparece, mostra o que faltava e o
 * fim, apaga os dois e termina. Não segura o arquivo entre as leituras: quem o criou pode apagá-lo.
 */
export function followFile(file: string, show: (text: string) => void, ended: () => void): () => void {
  const decoder = new StringDecoder('utf8');
  let offset = 0;
  let stopped = false;

  const drain = async (): Promise<void> => {
    const handle = await fs.open(file, 'r').catch(() => null);
    try {
      for (let read = -1; handle && read !== 0 && !stopped; ) {
        const chunk = await handle.read(Buffer.alloc(CHUNK_BYTES), 0, CHUNK_BYTES, offset);
        read = chunk.bytesRead;
        offset += read;
        show(decoder.write(chunk.buffer.subarray(0, read)));
      }
    } finally {
      await handle?.close();
    }
  };

  const tick = async (): Promise<void> => {
    // Lido antes do resto: o que chegou até o `.done` já está todo no arquivo.
    const footer = await fs.readFile(`${file}.done`, 'utf8').catch(() => null);
    await drain().catch(() => undefined);
    if (stopped) {
      return;
    }
    if (footer === null) {
      setTimeout(() => void tick(), TICK_MS);
      return;
    }
    show(footer);
    await Promise.all([file, `${file}.done`].map((target) => fs.rm(target, { force: true }).catch(() => undefined)));
    ended();
  };

  void tick();
  return () => {
    stopped = true;
  };
}
