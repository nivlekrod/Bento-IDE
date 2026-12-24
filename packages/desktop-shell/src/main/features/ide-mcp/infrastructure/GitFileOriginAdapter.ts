import path from 'node:path';
import { sameDirectory } from '@bento/core-domain';
import { type GitRunner } from '../../../shared/gitRunner';
import { realDirectory } from '../../../shared/realDirectory';
import { type FileOriginGateway } from '../application/ToolTypes';

const CACHE_TTL_MS = 5_000;
const CACHE_MAX_ENTRIES = 64;
const GIT_TIMEOUT_MS = 3_000;

interface Checkout {
  readonly top: string;
  readonly branch: string;
}

/**
 * Diz de onde vem um arquivo fora da pasta da aba: qual checkout dentro da pasta vinculada e em
 * que branch. Um `git rev-parse` por pasta, só quando um arquivo de fora é aberto, com cache curto
 * e pequeno; nada fica observando o disco.
 */
export class GitFileOriginAdapter implements FileOriginGateway {
  private readonly cache = new Map<string, { readonly at: number; readonly value: Checkout | null }>();

  public constructor(
    private readonly git: GitRunner,
    private readonly now: () => number = Date.now
  ) {}

  public async describe(absolutePath: string, projectDirectory: string): Promise<string> {
    const checkout = await this.checkoutOf(path.dirname(absolutePath));
    if (!checkout) {
      return sameDirectory(path.dirname(absolutePath), projectDirectory) ? 'raiz do projeto, fora de git' : 'fora de git';
    }
    return `${this.placeOf(checkout.top, await realDirectory(projectDirectory))} · branch ${checkout.branch}`;
  }

  private placeOf(top: string, projectDirectory: string): string {
    const relative = path.relative(projectDirectory, top);
    if (relative === '') {
      return 'raiz do projeto';
    }
    return relative.startsWith('..') || path.isAbsolute(relative) ? path.basename(top) : relative.split(path.sep).join('/');
  }

  private async checkoutOf(directory: string): Promise<Checkout | null> {
    const hit = this.cache.get(directory);
    if (hit && this.now() - hit.at < CACHE_TTL_MS) {
      return hit.value;
    }
    const value = await this.query(directory);
    this.cache.delete(directory);
    this.cache.set(directory, { at: this.now(), value });
    if (this.cache.size > CACHE_MAX_ENTRIES) {
      this.cache.delete(this.cache.keys().next().value as string);
    }
    return value;
  }

  private async query(directory: string): Promise<Checkout | null> {
    try {
      const [top, ref] = (await this.git(directory, ['rev-parse', '--show-toplevel', '--abbrev-ref', 'HEAD'], { timeout: GIT_TIMEOUT_MS })).trim().split('\n');
      if (!top || !ref) {
        return null;
      }
      return { top: top.trim(), branch: ref.trim() === 'HEAD' ? 'HEAD destacado' : ref.trim() };
    } catch {
      return null;
    }
  }
}
