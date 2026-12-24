import fs from 'node:fs/promises';
import path from 'node:path';
import {
  type DiscoveredRepository,
  type RepositoryDiscovery,
  type RepositoryDiscoveryGateway,
  sameDirectory
} from '@bento/core-domain';
import { type GitRunner } from '../../../shared/gitRunner';


/** Dependências e saídas de build: nunca guardam repositório do usuário e costumam ser enormes. */
const SKIPPED_DIRS = new Set([
  'node_modules', 'vendor', 'dist', 'build', 'out', 'target', 'coverage', '__pycache__', 'venv'
]);
const MAX_DEPTH = 6;
const MAX_VISITED_DIRS = 5000;
const EMPTY: RepositoryDiscovery = { insideRepository: false, repositories: [], truncated: false };

interface ScanResult {
  readonly candidates: ReadonlyArray<string>;
  readonly truncated: boolean;
}

interface DirListing {
  readonly hasDotGit: boolean;
  readonly children: ReadonlyArray<string>;
}

/** Subpastas reais (link simbólico não conta), sem ocultas e sem as geradas. */
async function listDir(dir: string): Promise<DirListing> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const children = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED_DIRS.has(entry.name))
    .map((entry) => path.join(dir, entry.name));
  return { hasDotGit: entries.some((entry) => entry.name === '.git'), children };
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * Pasta vinculada que tem vários repositórios filhos (cada um com seu remoto). Se a própria pasta
 * já responde ao Git, é o modo de sempre e nada é varrido.
 */
export class FsRepositoryDiscoveryAdapter implements RepositoryDiscoveryGateway {
  public constructor(private readonly runGit: GitRunner) {}

  public async discover(linkedFolderPath: string): Promise<RepositoryDiscovery> {
    const root = await fs.realpath(linkedFolderPath).catch(() => null);
    if (!root) {
      return EMPTY;
    }
    if ((await this.git(root, ['rev-parse', '--show-toplevel'])) !== null) {
      return { insideRepository: true, repositories: [await this.describe(root, root)], truncated: false };
    }
    const scan = await this.scan(root);
    const repositories: DiscoveredRepository[] = [];
    for (const dir of scan.candidates) {
      if (await this.isIndependentRepository(root, dir)) {
        repositories.push(await this.describe(root, dir));
      }
    }
    repositories.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
    return { insideRepository: false, repositories, truncated: scan.truncated };
  }

  /** Busca em largura; para de descer ao achar `.git` (não entra em repositório já achado). */
  private async scan(root: string): Promise<ScanResult> {
    const candidates: string[] = [];
    let level: ReadonlyArray<string> = [root];
    let visited = 0;
    for (let depth = 0; depth <= MAX_DEPTH && level.length > 0; depth += 1) {
      const next: string[] = [];
      for (const dir of level) {
        visited += 1;
        if (visited > MAX_VISITED_DIRS) {
          return { candidates, truncated: true };
        }
        const listing = await listDir(dir);
        if (listing.hasDotGit && dir !== root) {
          candidates.push(dir);
        } else {
          next.push(...listing.children);
        }
      }
      level = next;
    }
    return { candidates, truncated: false };
  }

  /**
   * O Git confirma que a pasta é raiz de checkout (descarta `.git` quebrado) e, se for worktree de
   * um repositório que já está na pasta (ex.: `wt-*` do frontend), não conta como repositório novo.
   */
  private async isIndependentRepository(root: string, dir: string): Promise<boolean> {
    const topLevel = await this.git(dir, ['rev-parse', '--show-toplevel']);
    if (!topLevel || !sameDirectory(topLevel, dir)) {
      return false;
    }
    const commonDir = await this.git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    const mainCheckout = commonDir && path.basename(commonDir) === '.git' ? path.dirname(commonDir) : dir;
    return sameDirectory(mainCheckout, dir) || !isInside(root, mainCheckout);
  }

  private async describe(root: string, dir: string): Promise<DiscoveredRepository> {
    const relative = path.relative(root, dir).split(path.sep).join('/');
    const branch = await this.git(dir, ['branch', '--show-current']);
    return {
      relativePath: relative.length > 0 ? relative : '.',
      name: path.basename(dir),
      currentBranch: branch && branch.length > 0 ? branch : null
    };
  }

  /** Saída sem espaços nas pontas; null quando o Git falha. */
  private async git(cwd: string, args: ReadonlyArray<string>): Promise<string | null> {
    try {
      return (await this.runGit(cwd, args)).trim();
    } catch {
      return null;
    }
  }
}
