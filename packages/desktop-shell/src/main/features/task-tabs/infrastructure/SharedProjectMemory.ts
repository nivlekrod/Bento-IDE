import fs from 'node:fs/promises';
import path from 'node:path';
import { linkedFolderOfEnvironment } from '../../../shared/environmentDirectory';
import { readIfExists, whileHeld } from '../../../shared/heldFiles';

/** Pasta de config do Claude de onde a memória antiga é copiada (só leitura). */
export interface MemorySource {
  readonly label: string;
  readonly configDir: string;
}

export interface SharedProjectMemoryDeps {
  /** `~/.config/bento/claude-memory`: uma pasta por repositório. */
  readonly baseDir: string;
  /** Contas do Bento e a pasta padrão `~/.claude`, lidas a cada abertura. */
  readonly sources: () => Promise<ReadonlyArray<MemorySource>>;
}

const MIGRATIONS_FILE = '.bento-memory-migrations.json';
const INDEX_FILE = 'MEMORY.md';

/** Mesmo nome que o Claude Code dá à pasta do projeto em `<config>/projects/`. */
export function encodeClaudeProjectDir(projectRoot: string): string {
  return projectRoot.replace(/[^A-Za-z0-9]/g, '-');
}

/**
 * Raiz do repositório: numa worktree (`.git` é arquivo `gitdir: <repo>/.git/worktrees/<nome>`)
 * é o checkout principal, como o Claude Code faz para a memória. Fora de git, a própria pasta.
 */
export async function projectRootOf(workspaceDirectory: string): Promise<string> {
  const dotGit = await fs.readFile(path.join(workspaceDirectory, '.git'), 'utf-8').catch(() => null);
  const pointer = dotGit ? /^gitdir:\s*(.+)$/m.exec(dotGit)?.[1]?.trim() : undefined;
  if (pointer && path.basename(path.dirname(pointer)) === 'worktrees') {
    return path.dirname(path.dirname(path.dirname(path.resolve(workspaceDirectory, pointer))));
  }
  // Ambiente da pasta mãe: a memória é a da pasta vinculada, compartilhada entre os ambientes.
  return (await linkedFolderOfEnvironment(workspaceDirectory)) ?? path.resolve(workspaceDirectory);
}

async function exists(target: string): Promise<boolean> {
  return fs.stat(target).then(() => true, () => false);
}

async function sameContent(a: string, b: string): Promise<boolean> {
  const [left, right] = await Promise.all([fs.readFile(a), fs.readFile(b)]);
  return left.equals(right);
}

async function listFiles(dir: string, prefix = ''): Promise<string[]> {
  const entries = await fs.readdir(path.join(dir, prefix), { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const rel = path.join(prefix, entry.name);
      if (entry.isDirectory()) {
        return listFiles(dir, rel);
      }
      return entry.isFile() ? [rel] : [];
    })
  );
  return nested.flat();
}

function slug(label: string): string {
  return label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'conta';
}

async function copyPrivate(from: string, to: string): Promise<void> {
  await fs.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
  await fs.copyFile(from, to);
  await fs.chmod(to, 0o600);
}

/** Índice: acrescenta as linhas da origem que ainda não existem no destino (nada é apagado). */
async function mergeIndex(from: string, to: string, extraLines: ReadonlyArray<string>): Promise<void> {
  const current = ((await readIfExists(to)) ?? '').trimEnd();
  const known = new Set(current.split('\n').map((line) => line.trim()).filter(Boolean));
  const incoming = [...((await readIfExists(from)) ?? '').split('\n'), ...extraLines];
  const added = incoming.filter((line) => {
    const key = line.trim();
    const fresh = key.length > 0 && !known.has(key);
    known.add(key);
    return fresh;
  });
  if (added.length === 0) {
    return;
  }
  const body = current ? `${current}\n${added.join('\n')}` : added.join('\n');
  await whileHeld(() => fs.writeFile(to, `${body}\n`, { mode: 0o600 }));
}

/** Arquivo que já existe com outro conteúdo: a versão da origem entra ao lado, com o nome da conta. */
async function copyWithoutOverwrite(from: string, target: string, rel: string, label: string): Promise<string | null> {
  const dest = path.join(target, rel);
  if (!(await exists(dest))) {
    await copyPrivate(from, dest);
    return null;
  }
  if (await sameContent(from, dest)) {
    return null;
  }
  const parsed = path.parse(rel);
  for (let attempt = 1; ; attempt += 1) {
    const suffix = attempt === 1 ? slug(label) : `${slug(label)}-${attempt}`;
    const renamed = path.join(parsed.dir, `${parsed.name}.${suffix}${parsed.ext}`);
    const renamedPath = path.join(target, renamed);
    if (!(await exists(renamedPath))) {
      await copyPrivate(from, renamedPath);
      return renamed;
    }
    if (await sameContent(from, renamedPath)) {
      return null;
    }
  }
}

/**
 * Junta a memória antiga de uma origem na pasta compartilhada, uma vez por origem
 * (registrado em `.bento-memory-migrations.json`): o que o Claude apagar depois não volta.
 * Nunca sobrescreve nem apaga; a origem só é lida.
 */
export async function migrateMemorySource(target: string, source: { readonly label: string; readonly dir: string }): Promise<boolean> {
  const ledgerPath = path.join(target, MIGRATIONS_FILE);
  const ledger = JSON.parse((await readIfExists(ledgerPath)) ?? '{"migrated":[]}') as { migrated: string[] };
  if (ledger.migrated.includes(source.dir) || !(await exists(source.dir))) {
    return false;
  }
  const files = await listFiles(source.dir);
  const renamedLines: string[] = [];
  for (const rel of files.filter((file) => file !== INDEX_FILE)) {
    const renamed = await copyWithoutOverwrite(path.join(source.dir, rel), target, rel, source.label);
    if (renamed) {
      renamedLines.push(`- [${renamed}](${renamed}): versão de "${rel}" que veio da conta ${source.label}`);
    }
  }
  if (files.includes(INDEX_FILE) || renamedLines.length > 0) {
    await mergeIndex(path.join(source.dir, INDEX_FILE), path.join(target, INDEX_FILE), renamedLines);
  }
  ledger.migrated.push(source.dir);
  await fs.writeFile(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`, { mode: 0o600 });
  return true;
}

/**
 * Uma memória do Claude por repositório, igual para todas as abas (raiz e worktrees) e todas
 * as contas: o Bento passa `autoMemoryDirectory` (via `--settings`) apontando para cá.
 */
export class SharedProjectMemory {
  private readonly queue = new Map<string, Promise<unknown>>();

  public constructor(private readonly deps: SharedProjectMemoryDeps) {}

  public async prepare(workspaceDirectory: string): Promise<string> {
    const root = await projectRootOf(workspaceDirectory);
    const encoded = encodeClaudeProjectDir(root);
    const target = path.join(this.deps.baseDir, encoded);
    // Duas abas abrindo juntas: a migração do mesmo projeto roda uma de cada vez.
    const previous = this.queue.get(target) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.migrate(target, encoded));
    this.queue.set(target, run);
    await run;
    return target;
  }

  private async migrate(target: string, encoded: string): Promise<void> {
    await fs.mkdir(target, { recursive: true, mode: 0o700 });
    for (const source of await this.deps.sources()) {
      await migrateMemorySource(target, { label: source.label, dir: path.join(source.configDir, 'projects', encoded, 'memory') });
    }
  }
}
