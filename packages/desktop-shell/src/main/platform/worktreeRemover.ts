import fs from 'node:fs/promises';
import path from 'node:path';
import { sameDirectory } from '@bento/core-domain';
import { type GitRunner } from '../shared/gitRunner';
import { removeTree } from '../shared/heldFiles';
import { realDirectory } from '../shared/realDirectory';
import { type RemoveWorktreeOptions, type WorktreeRemover } from '../shared/worktreeRemover';

const MAX_LINK_SWEEPS = 3;

/** Recusa nossa, no formato do erro do git (a mensagem vem no `stderr`). */
class RemovalRefusedError extends Error {
  public readonly stderr = this.message;
}

async function gitRemove(git: GitRunner, mainRepository: string, directory: string, { force, timeout }: RemoveWorktreeOptions): Promise<void> {
  await git(mainRepository, ['worktree', 'remove', ...(force ? ['--force'] : []), path.resolve(directory)], timeout ? { timeout } : {});
}

/** Todo link (junction ou symlink) da árvore, sem entrar em nenhum. Outro disco montado dentro dela: recusa. */
async function findLinks(directory: string, volume: number): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const found = await Promise.all(
    entries.map(async (entry) => {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        return findLinks(target, volume);
      }
      const info = entry.isSymbolicLink() ? await fs.lstat(target) : null;
      if (info?.isDirectory() && info.dev !== volume) {
        throw new RemovalRefusedError(`há outro disco montado em ${target}`);
      }
      // Pasta do OneDrive também se diz link na listagem, mas é pasta de verdade.
      return info?.isDirectory() ? findLinks(target, volume) : info?.isSymbolicLink() ? [target] : [];
    })
  );
  return found.flat();
}

/** Desfaz os links e só volta quando uma varredura não acha mais nenhum (um `npm install` pode estar criando). */
async function detachLinks(directory: string): Promise<void> {
  const { dev } = await fs.lstat(directory);
  for (let sweep = 0; sweep < MAX_LINK_SWEEPS; sweep += 1) {
    const links = await findLinks(directory, dev);
    if (links.length === 0) {
      return;
    }
    await Promise.all(links.map((link) => fs.unlink(link)));
  }
  throw new RemovalRefusedError('algum programa continua criando links dentro da pasta');
}

/** O que o git sabe da worktree; undefined = não é uma dele. */
async function registeredWorktree(git: GitRunner, mainRepository: string, directory: string): Promise<{ readonly block: string } | undefined> {
  const [, ...linked] = (await git(mainRepository, ['worktree', 'list', '--porcelain'])).split(/\r?\n\r?\n/);
  const entries = await Promise.all(
    linked.map(async (block) => ({ block, directory: await realDirectory(/^worktree (.+)$/m.exec(block)?.[1] ?? mainRepository) }))
  );
  return entries.find((item) => sameDirectory(item.directory, directory));
}

/** As recusas do git, conferidas antes: com os links desfeitos seria tarde para desistir. */
async function assertRemovable(git: GitRunner, mainRepository: string, directory: string, force: boolean): Promise<void> {
  const entry = await registeredWorktree(git, mainRepository, directory);
  if (!entry || sameDirectory(directory, await realDirectory(mainRepository))) {
    throw new RemovalRefusedError(`${directory} não é uma worktree deste repositório`);
  }
  if (/^locked/m.test(entry.block)) {
    throw new RemovalRefusedError('a worktree está travada (git worktree lock)');
  }
  if (!force && (await git(directory, ['status', '--porcelain', '--ignore-submodules=none'])).trim() !== '') {
    throw new RemovalRefusedError('a worktree tem alteração não commitada');
  }
}

/**
 * Com um programa ainda dentro da pasta, o git para no meio: já esqueceu a worktree e deixa a pasta para trás,
 * sem dono. Só nesse caso o resto sai por aqui; se ele ainda a conhece, a recusa é dele.
 */
async function finishRemoval(git: GitRunner, mainRepository: string, directory: string, refusal: unknown): Promise<void> {
  if (await registeredWorktree(git, mainRepository, directory)) {
    throw refusal;
  }
  await removeTree(directory).catch(() => {
    throw new RemovalRefusedError(`um programa ainda usa ${directory}: feche o programa e apague a pasta`);
  });
}

/** O git e o `rm` do Linux apagam o link e param nele. */
function posixRemover(git: GitRunner): WorktreeRemover {
  return {
    removeWorktree: (mainRepository, directory, options) => gitRemove(git, mainRepository, directory, options),
    removeFolder: (directory) => fs.rm(directory, { recursive: true, force: true })
  };
}

/**
 * No Windows, git antigo entra na junction e apaga o alvo; git novo (2.56) não entra, mas deixa a pasta
 * para trás. Sem nenhum link na árvore, os dois fazem o certo.
 */
function windowsRemover(git: GitRunner): WorktreeRemover {
  return {
    removeWorktree: async (mainRepository, directory, options) => {
      const real = await realDirectory(directory);
      await assertRemovable(git, mainRepository, real, options.force);
      await detachLinks(real);
      await gitRemove(git, mainRepository, real, options).catch((error: unknown) => finishRemoval(git, mainRepository, real, error));
    },
    removeFolder: async (directory) => {
      const info = await fs.lstat(directory).catch(() => null);
      if (info?.isDirectory()) {
        await detachLinks(directory);
      }
      await removeTree(directory);
    }
  };
}

export function createWorktreeRemover(platform: NodeJS.Platform, git: GitRunner): WorktreeRemover {
  return platform === 'win32' ? windowsRemover(git) : posixRemover(git);
}
