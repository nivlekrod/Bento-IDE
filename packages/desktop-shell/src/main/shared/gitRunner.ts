import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
/** Acento sem escape octal na saída; caminho com mais de 260 letras no Windows. */
const FIXED_CONFIG = ['-c', 'core.quotepath=false', '-c', 'core.longpaths=true'];

export interface GitCallOptions {
  readonly timeout?: number;
  readonly maxBuffer?: number;
  /** Troca o ambiente inteiro do git (ex.: sem prompt de senha). */
  readonly env?: NodeJS.ProcessEnv;
}

/** Roda o git numa pasta e devolve o stdout; falha sobe com o `stderr` no erro. */
export type GitRunner = (cwd: string, args: ReadonlyArray<string>, options?: GitCallOptions) => Promise<string>;

/** Único lugar que chama o git: argumentos em lista (sem shell) e sem janela de console no Windows. */
export function createGitRunner(binary: string): GitRunner {
  return async (cwd, args, options = {}) => {
    const { stdout } = await execFileAsync(binary, [...FIXED_CONFIG, '-C', cwd, ...args], { encoding: 'utf-8', windowsHide: true, ...options });
    return stdout;
  };
}
