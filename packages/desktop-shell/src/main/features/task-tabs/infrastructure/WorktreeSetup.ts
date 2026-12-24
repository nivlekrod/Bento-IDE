import fs from 'node:fs/promises';
import path from 'node:path';
import { type GitRunner } from '../../../shared/gitRunner';
import { type SharedFiles } from '../../../shared/sharedFiles';
import { linkSharedDependencies } from './SharedDependencyLinker';
import { addExcludeEntries } from './GitInfoExclude';
import { AUTOMATIC_CLAUDE_PATHS, copiedNotices, linkProjectSharedPaths } from './SharedPathsLinker';
import { resolveCommonGitDir, resolveDependencySource } from './gitRepoQueries';

/** O git e o link de arquivo do sistema, escolhidos no bootstrap. */
export interface WorktreeTools {
  readonly git: GitRunner;
  readonly files: SharedFiles;
}

export interface WorktreeSetupRequest {
  readonly projectRootPath: string;
  readonly baseBranch?: string | undefined;
  readonly sharedPaths?: ReadonlyArray<string> | undefined;
}

async function pathExists(targetPath: string): Promise<boolean> {
  return fs.lstat(targetPath).then(
    () => true,
    () => false
  );
}

/** `.env*` da raiz que ainda não existem na worktree (cópia independente). */
async function copyEnvFiles(sourceDir: string, targetDir: string): Promise<void> {
  const entries = await fs.readdir(sourceDir, { withFileTypes: true });
  for (const entry of entries) {
    const destPath = path.join(targetDir, entry.name);
    if (entry.isFile() && entry.name.startsWith('.env') && !(await pathExists(destPath))) {
      await fs.copyFile(path.join(sourceDir, entry.name), destPath);
    }
  }
}

/**
 * Configuração do projeto em toda worktree que o Bento cria ou adota, sem o Claude precisar saber
 * quais são: `.env` copiado, dependências (`node_modules`, `.venv`) e pastas compartilhadas por link
 * (sempre `.claude/skills` e `.claude/commands`), e os links fora do git pelo `info/exclude`. Nunca
 * sobrescreve o que a worktree já tem. `.env` antes dos links: um `.env` compartilhado vira link e a
 * cópia não pode escrever através dele. Devolve os avisos para a pessoa.
 */
export async function applyWorktreeSetup(tools: WorktreeTools, request: WorktreeSetupRequest, targetDir: string): Promise<string[]> {
  const { git, files } = tools;
  await copyEnvFiles(request.projectRootPath, targetDir);
  const dependencySource = await resolveDependencySource(git, request.projectRootPath, request.baseBranch);
  const report = await linkSharedDependencies(dependencySource, targetDir);
  const shared = await linkProjectSharedPaths(files, request.projectRootPath, targetDir, [...AUTOMATIC_CLAUDE_PATHS, ...(request.sharedPaths ?? [])]);
  await excludeFromGit(git, targetDir, [...report.linked, ...shared.linked.map((item) => `/${item}`)]);
  return copiedNotices(shared.copied);
}

async function excludeFromGit(git: GitRunner, targetDir: string, toExclude: ReadonlyArray<string>): Promise<void> {
  const commonGitDir = toExclude.length > 0 ? await resolveCommonGitDir(git, targetDir) : null;
  if (commonGitDir) {
    await addExcludeEntries(commonGitDir, toExclude);
  }
}

/**
 * Skills instaladas depois de a worktree existir (R74): o mesmo link de `.claude/skills` da criação,
 * fora do git. Nunca sobrescreve: pasta própria da worktree ganha só os itens que faltam.
 */
export async function linkProjectSkills(tools: WorktreeTools, projectRootPath: string, targetDir: string): Promise<void> {
  const shared = await linkProjectSharedPaths(tools.files, projectRootPath, targetDir, ['.claude/skills']);
  await excludeFromGit(tools.git, targetDir, shared.linked.map((item) => `/${item}`));
}
