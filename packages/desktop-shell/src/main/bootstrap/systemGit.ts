import { locateGit } from '../platform/gitBinary';
import { createWorktreeRemover } from '../platform/worktreeRemover';
import { createGitRunner } from '../shared/gitRunner';

/** O git da máquina, um só para todos os adaptadores. */
export const systemGit = createGitRunner(locateGit(process.platform, process.env));

/** Quem apaga worktree, com o cuidado de cada sistema com os links dentro dela. */
export const systemWorktreeRemover = createWorktreeRemover(process.platform, systemGit);
