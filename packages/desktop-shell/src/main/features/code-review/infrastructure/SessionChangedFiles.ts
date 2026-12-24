import fs from 'node:fs/promises';
import path from 'node:path';
import { pathKey } from '@bento/core-domain';
import { type ChangedFileDto } from '../../../../shared/contracts/changed-files-ipc';
import { listEnvironmentCheckouts } from '../../../shared/environmentDirectory';
import { type GitRunner } from '../../../shared/gitRunner';
import { changeTypeOf, parsePorcelainZ } from './gitPorcelain';
import { OutsideTabChanges } from './OutsideTabChanges';


/** Limites da lista: a pasta da aba pode ter milhares de arquivos fora do git (relatórios, evidências). */
const MAX_OWN_FILES = 200;
const MAX_OUTSIDE_FILES = 100;
const OUTSIDE_TTL_MS = 10_000;

export interface SessionScope {
  readonly workspaceDirectory: string;
  /** Pasta vinculada ao projeto (mãe das worktrees). */
  readonly projectDirectory: string;
  /** Registro da aba: caminho citado pelo Claude dela → primeira vez (ms). */
  readonly claimed: ReadonlyMap<string, number>;
  /** Worktrees gravadas na aba (`create_worktree`): entram inteiras, como a pasta da aba. */
  readonly tabCheckouts?: ReadonlyArray<string>;
}

interface Checkout {
  readonly directory: string;
  /** Prefixo do caminho na lista (`backend/` num ambiente com vários repositórios). */
  readonly prefix: string;
}

interface Dated {
  readonly file: ChangedFileDto;
  /** null = não existe mais (apagado). */
  readonly modifiedAtMs: number | null;
}

async function withDates(files: ReadonlyArray<ChangedFileDto>): Promise<Dated[]> {
  return Promise.all(
    files.map(async (file) => {
      const stat = await fs.stat(file.path).catch(() => null);
      return { file, modifiedAtMs: stat?.isFile() ? stat.mtimeMs : null };
    })
  );
}

/** Mais recente primeiro (o que o Claude acabou de mexer fica no topo); apagados no fim. */
function newestFirst(dated: ReadonlyArray<Dated>, limit: number): ChangedFileDto[] {
  return [...dated]
    .sort((a, b) => (b.modifiedAtMs ?? -1) - (a.modifiedAtMs ?? -1))
    .slice(0, limit)
    .map((item) => item.file);
}

/** Worktree da aba que a pasta dela ainda não cobre; o rótulo leva o caminho a partir da aba (`worktrees/x/...`). */
function withTabCheckouts(checkouts: ReadonlyArray<Checkout>, scope: SessionScope): Checkout[] {
  const known = new Set(checkouts.map((checkout) => pathKey(checkout.directory)));
  const extra = (scope.tabCheckouts ?? [])
    .filter((directory) => !known.has(pathKey(directory)))
    .map((directory) => {
      const relative = path.relative(scope.workspaceDirectory, directory);
      const label = relative.length > 0 && !relative.startsWith('..') ? relative : path.basename(directory);
      return { directory, prefix: `${label.split(path.sep).join('/')}/` };
    });
  return [...checkouts, ...extra];
}

/**
 * Arquivos alterados da sessão do Claude, para a lista "Modificados" do Code:
 * - a pasta da aba inteira (cada repositório, num ambiente com vários);
 * - fora dela, só o que o Claude **desta** aba citou (`OutsideTabChanges`): worktrees de outra
 *   branch, criadas por ele ou não, e arquivos fora de git da pasta vinculada. Nada de outra aba.
 * Só lê (`git status`, `git log`, `stat`); nada é escrito.
 */
export class SessionChangedFilesScanner {
  private outsideCache: { key: string; at: number; files: ChangedFileDto[] } | null = null;
  private readonly outside: OutsideTabChanges;

  public constructor(
    private readonly runGit: GitRunner,
    private readonly now: () => number = () => Date.now()
  ) {
    this.outside = new OutsideTabChanges((directory, args) => this.git(directory, args), now);
  }

  public async scan(scope: SessionScope): Promise<ChangedFileDto[]> {
    const checkouts = withTabCheckouts(await this.checkoutsOf(scope.workspaceDirectory), scope);
    const own = await Promise.all(checkouts.map((checkout) => this.changedIn(checkout.directory, checkout.prefix, '')));
    const outside = scope.claimed.size === 0 ? [] : await this.outsideFiles(scope, checkouts);
    return [...newestFirst(await withDates(own.flat()), MAX_OWN_FILES), ...outside];
  }

  private async checkoutsOf(workspaceDirectory: string): Promise<Checkout[]> {
    const inner = await listEnvironmentCheckouts(workspaceDirectory);
    if (inner.length === 0) {
      return [{ directory: workspaceDirectory, prefix: '' }];
    }
    return inner.map((relative) => ({ directory: path.join(workspaceDirectory, relative), prefix: `${relative}/` }));
  }

  private async changedIn(directory: string, prefix: string, group: string): Promise<ChangedFileDto[]> {
    const stdout = await this.git(directory, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
    return parsePorcelainZ(stdout).map((entry) => ({
      path: path.join(directory, entry.relativePath),
      label: `${prefix}${entry.relativePath}`,
      group,
      status: changeTypeOf(entry)
    }));
  }

  /** Fora da aba: relido no máximo a cada 10 s, ou logo que o Claude da aba citar algo novo. */
  private async outsideFiles(scope: SessionScope, checkouts: ReadonlyArray<Checkout>): Promise<ChangedFileDto[]> {
    const key = `${scope.workspaceDirectory}\0${scope.claimed.size}`;
    const cached = this.outsideCache;
    if (cached && cached.key === key && this.now() - cached.at < OUTSIDE_TTL_MS) {
      return cached.files;
    }
    const repositories = await Promise.all(checkouts.map((checkout) => this.outside.repositoryOf(checkout.directory)));
    const files = await this.outside.list({
      workspaceDirectory: scope.workspaceDirectory,
      projectDirectory: scope.projectDirectory,
      tabRepositories: new Set(repositories.filter((repo): repo is string => repo !== null)),
      claimed: scope.claimed
    });
    const newest = newestFirst(await withDates(files), MAX_OUTSIDE_FILES);
    this.outsideCache = { key, at: this.now(), files: newest };
    return newest;
  }

  private async git(directory: string, args: ReadonlyArray<string>): Promise<string> {
    try {
      return await this.runGit(directory, args, { maxBuffer: 8 * 1024 * 1024 });
    } catch {
      return '';
    }
  }
}
