import { locateGit } from '../platform/gitBinary';
import { createGitRunner } from '../shared/gitRunner';

/** O git da máquina, um só para todos os adaptadores. */
export const systemGit = createGitRunner(locateGit(process.platform, process.env));
