import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isInsideDirectory } from '@bento/core-domain';
import { type ProcessTrees } from '../../../shared/processTrees';

const PROFILE_FLAG = '--user-data-dir=';

/** O comando é de um navegador com perfil dentro de `profileRoot`? As aspas do Windows (pasta com espaço) não contam. */
export function usesProfileIn(profileRoot: string): (command: string) => boolean {
  return (command) => {
    const plain = command.replaceAll('"', '');
    const at = plain.indexOf(PROFILE_FLAG);
    return at >= 0 && isInsideDirectory(plain.slice(at + PROFILE_FLAG.length), profileRoot);
  };
}

/**
 * Abertura do Bento: o registro começa vazio, então todo Chromium com perfil em `profileRoot` é
 * sobra de um Bento que morreu à força (ou de teste que falhou). Encerra as árvores e apaga os perfis.
 */
export async function reapOrphanBrowsers(profileRoot: string, processes: ProcessTrees): Promise<number> {
  const orphans = await processes.find(usesProfileIn(path.resolve(profileRoot)));
  orphans.forEach((pid) => processes.kill(pid));
  const profiles = await fs.readdir(profileRoot).catch(() => []);
  await Promise.all(profiles.map((name) => fs.rm(path.join(profileRoot, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
  return orphans.length;
}
