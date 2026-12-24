import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { comparableText } from '../../../shared/comparableText';

interface SharingRule {
  readonly dirName: string;
  /** Arquivos que definem o conteúdo da pasta. Só compartilha se forem idênticos nas duas worktrees. */
  readonly manifests: ReadonlyArray<string>;
}

// Whitelist deliberada. Caches e artefatos de build (.next, dist, .vite, build) têm estado próprio
// por worktree e NUNCA são compartilhados.
const SHARING_RULES: ReadonlyArray<SharingRule> = [
  {
    dirName: 'node_modules',
    manifests: ['package.json', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml']
  },
  {
    dirName: '.venv',
    manifests: [
      'requirements.txt',
      'requirements-dev.txt',
      'pyproject.toml',
      'poetry.lock',
      'uv.lock',
      'Pipfile.lock'
    ]
  }
];

export interface SkippedLink {
  readonly name: string;
  readonly reason: string;
}

export interface DependencyLinkReport {
  readonly linked: ReadonlyArray<string>;
  readonly skipped: ReadonlyArray<SkippedLink>;
}

async function hashIfExists(filePath: string): Promise<string | null> {
  try {
    const content = await fs.readFile(filePath);
    return createHash('sha256').update(comparableText(content)).digest('hex');
  } catch {
    return null;
  }
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.lstat(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function manifestsMatch(
  rule: SharingRule,
  sourceDir: string,
  targetDir: string
): Promise<'igual' | 'diferente' | 'sem-manifesto'> {
  let compared = 0;
  for (const manifest of rule.manifests) {
    const [sourceHash, targetHash] = await Promise.all([
      hashIfExists(path.join(sourceDir, manifest)),
      hashIfExists(path.join(targetDir, manifest))
    ]);
    if (sourceHash !== targetHash) {
      return 'diferente';
    }
    if (sourceHash !== null) {
      compared += 1;
    }
  }
  return compared === 0 ? 'sem-manifesto' : 'igual';
}

/** Junction não exige administrador no Windows; fora dele o Node ignora o tipo e cria um symlink. */
export const DIRECTORY_LINK = 'junction';

async function linkOne(
  rule: SharingRule,
  sourceDir: string,
  targetDir: string
): Promise<string | null> {
  const sourcePath = path.join(sourceDir, rule.dirName);
  const destPath = path.join(targetDir, rule.dirName);
  const sourceStat = await fs.stat(sourcePath).catch(() => null);
  if (!sourceStat?.isDirectory()) {
    return 'origem sem a pasta';
  }
  if (await pathExists(destPath)) {
    return 'destino já existe';
  }
  const match = await manifestsMatch(rule, sourceDir, targetDir);
  if (match !== 'igual') {
    return match === 'diferente' ? 'manifesto de dependências diferente' : 'sem manifesto';
  }
  await fs.symlink(await fs.realpath(sourcePath), destPath, DIRECTORY_LINK);
  return null;
}

/**
 * Reaproveita pastas de dependências entre checkouts por symlink, apenas quando seguro.
 * Nunca lança por causa de um link: falha vira item em `skipped`.
 */
export async function linkSharedDependencies(
  sourceDir: string,
  targetDir: string
): Promise<DependencyLinkReport> {
  const linked: string[] = [];
  const skipped: SkippedLink[] = [];
  for (const rule of SHARING_RULES) {
    try {
      const reason = await linkOne(rule, sourceDir, targetDir);
      if (reason === null) {
        linked.push(rule.dirName);
      } else {
        skipped.push({ name: rule.dirName, reason });
      }
    } catch (error: unknown) {
      skipped.push({
        name: rule.dirName,
        reason: error instanceof Error ? error.message : 'erro ao criar link'
      });
    }
  }
  return { linked, skipped };
}
