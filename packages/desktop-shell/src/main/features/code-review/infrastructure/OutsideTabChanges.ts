import fs from 'node:fs/promises';
import path from 'node:path';
import { type ChangedFileDto } from '../../../../shared/contracts/changed-files-ipc';
import { type GitRunner } from '../../../shared/gitRunner';
import { changeTypeOf, parsePorcelainZ } from './gitPorcelain';

export interface OutsideScope {
  readonly workspaceDirectory: string;
  /** Pasta vinculada ao projeto: fora de git, só arquivo daqui entra. */
  readonly projectDirectory: string;
  /** Repositórios da aba (`git-common-dir`): worktree deles fora da pasta vinculada também entra. */
  readonly tabRepositories: ReadonlySet<string>;
  /** Caminho citado pelo Claude da aba → primeira vez (ms). */
  readonly claimed: ReadonlyMap<string, number>;
}

interface Checkout {
  readonly top: string;
  readonly common: string;
}

/** Pasta que não era de git pode virar worktree (`git worktree add`): a resposta "não é" expira. */
const NOT_GIT_TTL_MS = 30_000;
/** Folga para o commit feito logo antes do primeiro registro (o hook roda depois do comando). */
const COMMIT_SLACK_MS = 60_000;
export const FOREIGN_GROUP = 'fora de git';

export function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Rótulo da lista: sempre com `/`. */
function slashed(relative: string): string {
  return relative.split(path.sep).join('/');
}

interface Existing {
  readonly directory: string;
  /** Data de modificação quando o próprio caminho citado é um arquivo; senão null. */
  readonly fileModifiedAtMs: number | null;
}

async function nearestExisting(target: string): Promise<Existing | null> {
  let current = target;
  for (;;) {
    const stat = await fs.stat(current).catch(() => null);
    if (stat) {
      const isTargetFile = stat.isFile() && current === target;
      return { directory: stat.isDirectory() ? current : path.dirname(current), fileModifiedAtMs: isTargetFile ? stat.mtimeMs : null };
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

/**
 * Pendente só conta se mudou depois que o Claude da aba chegou na worktree: ler (`ls`, `cat`) não
 * põe nada na lista, e alteração antiga ou de outra pessoa feita antes também não. Apagado não
 * tem data: fica de fora.
 */
async function changedSince(files: ReadonlyArray<ChangedFileDto>, sinceMs: number): Promise<ChangedFileDto[]> {
  const dated = await Promise.all(files.map(async (file) => ({ file, stat: await fs.stat(file.path).catch(() => null) })));
  return dated.filter(({ stat }) => stat !== null && stat.mtimeMs >= sinceMs).map(({ file }) => file);
}

/**
 * O que o Claude da aba mexeu fora da pasta dela. A aba dona é a que citou o caminho (Write/Edit
 * ou comando), nunca a data sozinha: o que outra aba mexeu não aparece aqui. Da worktree citada entra
 * só o que mudou desde a primeira citação (pendentes pela data, commits dele); fora de git, só o
 * arquivo citado e alterado na sessão.
 */
export class OutsideTabChanges {
  private readonly checkouts = new Map<string, { readonly value: Checkout | null; readonly at: number }>();

  public constructor(
    private readonly git: GitRunner,
    private readonly now: () => number = () => Date.now()
  ) {}

  public async list(scope: OutsideScope): Promise<ChangedFileDto[]> {
    const roots = {
      tab: await fs.realpath(scope.workspaceDirectory).catch(() => path.resolve(scope.workspaceDirectory)),
      project: await fs.realpath(scope.projectDirectory).catch(() => path.resolve(scope.projectDirectory)),
      scope
    };
    const worktrees = new Map<string, number>();
    const loose: ChangedFileDto[] = [];
    for (const [claimed, firstMs] of scope.claimed) {
      const found = await this.classify(claimed, firstMs, roots);
      if (found?.kind === 'worktree') {
        worktrees.set(found.top, Math.min(worktrees.get(found.top) ?? firstMs, firstMs));
      } else if (found?.kind === 'file') {
        loose.push({ path: claimed, label: slashed(path.relative(roots.project, claimed)), group: FOREIGN_GROUP, status: 'modified' });
      }
    }
    const lists = await Promise.all([...worktrees].map(([top, since]) => this.changesIn(top, since, roots.project)));
    return [...lists.flat(), ...loose];
  }

  /**
   * Caminho citado → worktree (de git, fora da aba, na pasta vinculada ou do mesmo repositório da aba)
   * ou arquivo fora de git da pasta vinculada alterado na sessão; null para o resto.
   */
  private async classify(
    claimed: string,
    firstMs: number,
    roots: { readonly tab: string; readonly project: string; readonly scope: OutsideScope }
  ): Promise<{ readonly kind: 'worktree'; readonly top: string } | { readonly kind: 'file' } | null> {
    if (isInside(claimed, roots.tab) || isInside(claimed, roots.scope.workspaceDirectory)) {
      return null;
    }
    const found = await nearestExisting(claimed);
    if (!found) {
      return null;
    }
    const checkout = await this.checkoutOf(found.directory);
    if (checkout) {
      return this.isTabWorktree(checkout, roots) ? { kind: 'worktree', top: checkout.top } : null;
    }
    const changedInSession = (found.fileModifiedAtMs ?? 0) >= firstMs - COMMIT_SLACK_MS;
    return changedInSession && isInside(claimed, roots.project) ? { kind: 'file' } : null;
  }

  /** Fora da aba e na pasta vinculada, ou worktree de um repositório da aba (ex.: `boss2.0-wt/<tarefa>`). */
  private isTabWorktree(checkout: Checkout, roots: { readonly tab: string; readonly project: string; readonly scope: OutsideScope }): boolean {
    const ours = isInside(checkout.top, roots.project) || roots.scope.tabRepositories.has(checkout.common);
    return ours && !isInside(checkout.top, roots.tab);
  }

  /** `git-common-dir` absoluto de uma pasta (mesmo repositório = mesmo valor). */
  public async repositoryOf(directory: string): Promise<string | null> {
    return (await this.checkoutOf(directory))?.common ?? null;
  }

  private async checkoutOf(directory: string): Promise<Checkout | null> {
    const hit = this.checkouts.get(directory);
    if (hit && (hit.value !== null || this.now() - hit.at < NOT_GIT_TTL_MS)) {
      return hit.value;
    }
    const [top, common] = (await this.git(directory, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir']))
      .trim()
      .split('\n');
    // O git do Windows devolve `C:/x`; aqui vale o caminho do sistema.
    const checkout = top && common ? { top: path.resolve(top.trim()), common: path.resolve(common.trim()) } : null;
    this.checkouts.delete(directory);
    this.checkouts.set(directory, { value: checkout, at: this.now() });
    if (this.checkouts.size > 512) {
      this.checkouts.delete(this.checkouts.keys().next().value as string);
    }
    return checkout;
  }

  /**
   * Arquivos dos commits feitos desde a primeira citação, só por quem commita nesta worktree
   * (`user.email`) e sem merges: commit de outra pessoa que entrou por merge ou pela base não conta.
   */
  private async committedSince(top: string, sinceMs: number): Promise<string> {
    const email = (await this.git(top, ['config', 'user.email'])).trim();
    if (!email) {
      return '';
    }
    const since = `--since=@${Math.floor((sinceMs - COMMIT_SLACK_MS) / 1000)}`;
    return this.git(top, ['log', since, `--committer=<${email}>`, '--fixed-strings', '--no-merges', '--name-only', '--format=', 'HEAD']);
  }

  private async changesIn(top: string, sinceMs: number, project: string): Promise<ChangedFileDto[]> {
    const [status, branch, log] = await Promise.all([
      this.git(top, ['status', '--porcelain=v1', '-z', '--untracked-files=all']),
      this.git(top, ['rev-parse', '--abbrev-ref', 'HEAD']),
      this.committedSince(top, sinceMs)
    ]);
    const place = isInside(top, project) && top !== project ? slashed(path.relative(project, top)) : path.basename(top);
    const group = `${place} · ${branch.trim() === 'HEAD' ? 'HEAD destacado' : branch.trim() || '?'}`;
    const pending = parsePorcelainZ(status).map((entry) => ({
      path: path.join(top, entry.relativePath),
      label: entry.relativePath,
      group,
      status: changeTypeOf(entry)
    }));
    const changed = await changedSince(pending, sinceMs - COMMIT_SLACK_MS);
    const seen = new Set(pending.map((file) => file.label));
    const committed = [...new Set(log.split('\n').map((line) => line.trim()))]
      .filter((relative) => relative && !seen.has(relative))
      .map((relative) => ({ path: path.join(top, relative), label: relative, group, status: 'committed' as const }));
    const existing = await Promise.all(committed.map(async (file) => ((await fs.stat(file.path).catch(() => null)) ? file : null)));
    return [...changed, ...existing.filter((file): file is (typeof committed)[number] => file !== null)];
  }
}
