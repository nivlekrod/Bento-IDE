import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { type BrowserPlaces } from '../../../shared/browserPlaces';

const BUILD_PATTERN = /^chromium-(\d+)$/;

async function isExecutable(file: string): Promise<boolean> {
  return fs.access(file, constants.X_OK).then(() => true, () => false);
}

/** Ordena os builds do cache do Playwright do mais novo para o mais antigo. */
export function sortBuilds(entries: ReadonlyArray<string>): string[] {
  return entries
    .filter((name) => BUILD_PATTERN.test(name))
    .sort((a, b) => Number(BUILD_PATTERN.exec(b)?.[1]) - Number(BUILD_PATTERN.exec(a)?.[1]));
}

/** O escolhido em `BENTO_BROWSER_PATH`; senão o do Playwright, o mais novo; senão um instalado na máquina. */
export async function findChromiumBinary(places: BrowserPlaces): Promise<string | null> {
  if (places.chosen) {
    return (await isExecutable(places.chosen)) ? places.chosen : null;
  }
  const entries = await fs.readdir(places.playwrightRoot).catch(() => [] as string[]);
  const downloaded = sortBuilds(entries).flatMap((build) => places.chromium.map((file) => path.join(places.playwrightRoot, build, file)));
  for (const candidate of [...downloaded, ...places.installed]) {
    if (await isExecutable(candidate)) {
      return candidate;
    }
  }
  return null;
}
