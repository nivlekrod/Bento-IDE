import { type SkippedFolder } from '@bento/core-domain';
import { type GitRunner } from '../../../shared/gitRunner';

/** Lista de arquivos de uma pasta pesada pode passar de 1 MB (limite padrão do execFile). */
const LS_TREE_MAX_BUFFER = 64 * 1024 * 1024;

/** Soma do tamanho dos arquivos da pasta no commit (o que iria para o disco); `-z` evita escapar nomes. */
async function folderBytes(git: GitRunner, repoDir: string, startPoint: string, folder: string): Promise<number> {
  const stdout = await git(repoDir, ['ls-tree', '-r', '-l', '-z', startPoint, '--', `${folder}/`], { maxBuffer: LS_TREE_MAX_BUFFER });
  return stdout
    .split('\0')
    .map((entry) => entry.split('\t')[0]?.trim().split(/\s+/) ?? [])
    .filter((fields) => fields[1] === 'blob')
    .reduce((total, fields) => total + (Number(fields[3]) || 0), 0);
}

/**
 * Confere antes de criar a worktree que cada pasta existe no commit de origem (pasta, não arquivo) e
 * devolve o tamanho de cada uma. Pasta que não existe é erro: nunca some calada (R55).
 */
export async function skippedFolderSizes(
  git: GitRunner,
  repoDir: string,
  startPoint: string,
  folders: ReadonlyArray<string>
): Promise<ReadonlyArray<SkippedFolder>> {
  return Promise.all(
    folders.map(async (folder) => {
      const type = await git(repoDir, ['cat-file', '-t', `${startPoint}:${folder}`]).then((out) => out.trim(), () => '');
      if (type !== 'tree') {
        throw new Error(`A pasta "${folder}" não existe em ${startPoint}: nada foi criado.`);
      }
      return { path: folder, bytes: await folderBytes(git, repoDir, startPoint, folder) };
    })
  );
}

/**
 * Worktree criada com `--no-checkout`: liga o sparse checkout só nela (o git guarda em `config.worktree`,
 * a raiz e as outras worktrees continuam completas) com tudo menos as pastas, e só então escreve os
 * arquivos. `git sparse-checkout disable` na worktree traz as pastas de volta.
 */
export async function checkoutWithoutFolders(git: GitRunner, worktreeDir: string, folders: ReadonlyArray<string>): Promise<void> {
  await git(worktreeDir, ['sparse-checkout', 'set', '--no-cone', '/*', ...folders.map((folder) => `!/${folder}/`)]);
  await git(worktreeDir, ['read-tree', '-mu', 'HEAD']);
}
