import path from 'node:path';
import { type ChangedFileDto } from '../../../../shared/contracts/changed-files-ipc';
import { type GitRunner } from '../../../shared/gitRunner';


/** Arquivo maior que isto não ganha cores no editor (comparar ficaria lento). */
const MAX_BYTES = 1024 * 1024;

/**
 * Conteúdo do arquivo no último commit, para o editor pintar o que mudou: novo = vazio (tudo
 * verde); alterado = `git show HEAD:./arquivo` na pasta dele; apagado ou já commitado = null.
 */
export class GitHeadContentAdapter {
  public constructor(private readonly git: GitRunner) {}

  public async read(file: ChangedFileDto): Promise<string | null> {
    if (file.status === 'created') {
      return '';
    }
    if (file.status !== 'modified') {
      return null;
    }
    try {
      return await this.git(path.dirname(file.path), ['show', `HEAD:./${path.basename(file.path)}`], { maxBuffer: MAX_BYTES });
    } catch {
      // Fora de git, sem HEAD, arquivo grande demais ou ainda não versionado.
      return null;
    }
  }
}
