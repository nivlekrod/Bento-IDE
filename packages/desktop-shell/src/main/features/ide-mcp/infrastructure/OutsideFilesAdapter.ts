import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { baseName, isInsideDirectory, joinPath } from '@bento/core-domain';
import { type GitRunner } from '../../../shared/gitRunner';
import { type OutsideFilesGateway } from '../application/ToolTypes';

const MAX_COPY_BYTES = 1_000_000;
const WORKTREES_TTL_MS = 10_000;
const TAB_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** Pastas da home que nunca viram cópia (chaves, credenciais, config do Bento e do Claude). */
const SENSITIVE_HOME_DIRS = [
  ...['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.password-store', '.config/bento', '.config/gcloud', '.claude', '.local/share/keyrings'],
  // Windows: as mesmas pastas em AppData; em `Microsoft` ficam as chaves e credenciais do usuário (DPAPI).
  ...['bento', 'gcloud', 'gnupg'].map((name) => `AppData/Roaming/${name}`),
  ...['Credentials', 'Crypto', 'Protect', 'Vault'].flatMap((name) => [`AppData/Roaming/Microsoft/${name}`, `AppData/Local/Microsoft/${name}`]),
  'AppData/Local/bento'
];
/** Nomes de arquivo que costumam guardar segredo. */
const SENSITIVE_NAMES = /^(\.env(\..*)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.claude\.json|credentials(\..*)?|id_[a-z0-9]+(\.pub)?|.*\.(pem|key|p12|pfx|keystore|jks|kdbx))$/i;
const SYSTEM_DIRS = ['/proc', '/sys', '/dev', '/run'];

/** Arquivo que não pode virar cópia: segredo provável ou pasta do sistema. */
export function isSensitivePath(absolutePath: string, home: string): boolean {
  if (SENSITIVE_NAMES.test(baseName(absolutePath))) {
    return true;
  }
  return [...SENSITIVE_HOME_DIRS.map((dir) => joinPath(home, dir)), ...SYSTEM_DIRS].some((dir) => isInsideDirectory(absolutePath, dir));
}

/** Saída de `git worktree list --porcelain`: as pastas de cada worktree. */
export function parseWorktreeList(output: string): string[] {
  return output.split('\n').flatMap((line) => (line.startsWith('worktree ') ? [line.slice('worktree '.length).trim()] : []));
}

export interface OutsideFilesDeps {
  /** `<config do Bento>/copias-fora-da-aba` (0700); uma pasta por aba, apagada ao fechar a aba. */
  readonly copiesRoot: string;
  readonly home: string;
  readonly git: GitRunner;
}

/**
 * Arquivos fora da pasta da aba, só para ver: as worktrees do projeto (o Bento cria as dele fora da
 * pasta vinculada) e, fora de tudo, uma cópia só leitura (0400) na config do Bento, nunca no projeto.
 */
export class OutsideFilesAdapter implements OutsideFilesGateway {
  private readonly worktreeCache = new Map<string, { readonly at: number; readonly dirs: ReadonlyArray<string> }>();

  public constructor(private readonly deps: OutsideFilesDeps) {}

  public async worktreesOf(projectDirectory: string): Promise<ReadonlyArray<string>> {
    const hit = this.worktreeCache.get(projectDirectory);
    if (hit && Date.now() - hit.at < WORKTREES_TTL_MS) {
      return hit.dirs;
    }
    const listed = await this.deps.git(projectDirectory, ['worktree', 'list', '--porcelain'], { timeout: 3000 }).catch(() => '');
    const dirs = parseWorktreeList(listed).map((dir) => path.resolve(dir));
    this.worktreeCache.set(projectDirectory, { at: Date.now(), dirs });
    return dirs;
  }

  public async copyForViewing(tabId: string, absolutePath: string): Promise<string> {
    if (!TAB_ID.test(tabId)) {
      throw new Error('Aba inválida.');
    }
    if (isSensitivePath(absolutePath, this.deps.home)) {
      throw new Error('Arquivo fora da pasta da aba que pode guardar segredo: não é copiado para o editor.');
    }
    const stat = await fs.stat(absolutePath).catch(() => null);
    if (!stat?.isFile()) {
      throw new Error('Arquivo não encontrado.');
    }
    if (stat.size > MAX_COPY_BYTES) {
      throw new Error('Arquivo grande demais (limite de 1 MB).');
    }
    const dir = path.join(this.deps.copiesRoot, tabId, crypto.createHash('sha256').update(absolutePath).digest('hex').slice(0, 12));
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const copy = path.join(dir, path.basename(absolutePath));
    // Cópia nova a cada abertura: mostra o arquivo como está agora.
    await fs.rm(copy, { force: true });
    await fs.copyFile(absolutePath, copy);
    await fs.chmod(copy, 0o400);
    return copy;
  }

  /** Aba fechada: as cópias dela saem. */
  public async removeTab(tabId: string): Promise<void> {
    if (TAB_ID.test(tabId)) {
      await removeTree(path.join(this.deps.copiesRoot, tabId));
    }
  }

  /** Na abertura do app: cópias de abas que não existem mais saem. */
  public async pruneExcept(openTabIds: ReadonlySet<string>): Promise<void> {
    for (const name of await fs.readdir(this.deps.copiesRoot).catch(() => [] as string[])) {
      if (!openTabIds.has(name)) {
        await removeTree(path.join(this.deps.copiesRoot, name));
      }
    }
  }
}

/** Cópias são 0400: a pasta volta a ter escrita antes de apagar. */
async function removeTree(dir: string): Promise<void> {
  await fs.chmod(dir, 0o700).catch(() => undefined);
  await fs.rm(dir, { recursive: true, force: true });
}
