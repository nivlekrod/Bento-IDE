import { locateGit } from '../platform/gitBinary';
import { createSharedFiles } from '../platform/sharedFiles';
import { createWorktreeRemover } from '../platform/worktreeRemover';
import { createGitRunner } from '../shared/gitRunner';

/** O git da máquina, um só para todos os adaptadores. */
export const systemGit = createGitRunner(locateGit(process.platform, process.env));

/** Como um arquivo da raiz aparece também na worktree. */
export const systemSharedFiles = createSharedFiles(process.platform);

/** Quem apaga worktree, com o cuidado de cada sistema com os links dentro dela. */
export const systemWorktreeRemover = createWorktreeRemover(process.platform, systemGit);
