import fs from 'node:fs';
import path from 'node:path';

/**
 * Apaga uma pasta sem voltar ao laço de eventos (o app está fechando). O `rmSync` do Node não apaga
 * nada, e não avisa, quando o caminho tem acento no Windows. Link sai; o que ele aponta fica.
 */
export function removeFolderNow(folder: string): void {
  if (!fs.existsSync(folder)) {
    return;
  }
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const target = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      removeFolderNow(target);
    } else {
      fs.unlinkSync(target);
    }
  }
  fs.rmdirSync(folder);
}
