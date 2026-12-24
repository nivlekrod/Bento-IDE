import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { type SharedFiles } from '../shared/sharedFiles';

const linuxSharedFiles: SharedFiles = {
  share: async (source, dest) => {
    await fs.symlink(source, dest, 'file');
    return 'linked';
  },
  isShared: async (dest, source) => {
    const target = await fs.readlink(dest).catch(() => null);
    return target !== null && path.resolve(path.dirname(dest), target) === source;
  }
};

/** Mesmo arquivo no disco, por dois caminhos diferentes. O próprio original (até visto por uma junction) não conta. */
async function isOtherNameOf(dest: string, source: string): Promise<boolean> {
  const [left, right] = await Promise.all([fs.lstat(dest, { bigint: true }), fs.lstat(source, { bigint: true })]);
  if (!left.isFile() || left.ino !== right.ino || left.dev !== right.dev) {
    return false;
  }
  const [destReal, sourceReal] = await Promise.all([fs.realpath(dest), fs.realpath(source)]);
  return destReal !== sourceReal;
}

/**
 * Windows: symlink de arquivo exige administrador ou Modo de Desenvolvedor; hardlink não. Ele só existe
 * dentro do mesmo disco (NTFS): fora disso fica uma cópia, e quem chama avisa. Programa que salva
 * trocando o arquivo por um novo desfaz o hardlink, e a partir daí os dois seguem separados.
 */
function windowsSharedFiles(link: typeof fs.link): SharedFiles {
  return {
    share: async (source, dest) => {
      try {
        await link(source, dest);
        return 'linked';
      } catch {
        await fs.copyFile(source, dest, constants.COPYFILE_EXCL);
        return 'copied';
      }
    },
    isShared: (dest, source) => isOtherNameOf(dest, source).catch(() => false)
  };
}

export function createSharedFiles(platform: NodeJS.Platform, link: typeof fs.link = fs.link): SharedFiles {
  return platform === 'win32' ? windowsSharedFiles(link) : linuxSharedFiles;
}
