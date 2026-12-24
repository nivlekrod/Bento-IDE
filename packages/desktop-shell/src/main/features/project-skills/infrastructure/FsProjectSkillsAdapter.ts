import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { type CatalogSkill, type InstalledSkillState, isBentoSkillName, type ProjectSkillsGateway } from '@bento/core-domain';
import { type GitRunner } from '../../../shared/gitRunner';
import { renameWithRetry } from '../../../shared/renameWithRetry';
import { type SharedFiles } from '../../../shared/sharedFiles';
import { addExcludeEntries, linkProjectSkills, removeExcludeEntries } from '../../task-tabs';
import { readSkillMarker, SKILL_MARKER_FILE, skillFolderHash, skillMarkerContent } from './skillFolder';

export interface SkillSource {
  folderOf(name: string): string;
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** O caminho mais fundo que já existe, resolvido: `.claude` ou `.claude/skills` como link para fora é recusado. */
async function assertInsideProject(root: string, target: string): Promise<void> {
  let current = target;
  while (isInside(root, current)) {
    const real = await fs.realpath(current).catch(() => null);
    if (real !== null) {
      if (!isInside(root, real)) {
        throw new Error(`${path.relative(root, current)} aponta para fora do projeto: as skills do Bento não entram aí.`);
      }
      return;
    }
    current = path.dirname(current);
  }
}

interface SkillPaths {
  readonly root: string;
  readonly dir: string;
}

/**
 * Skills do Bento em `<pasta do projeto>/.claude/skills/<bento-...>`: só escreve aí (nome conferido,
 * nada de `..` nem link para fora), deixa fora do git pelo `info/exclude` do repositório e só apaga
 * pasta com a marca `.bento-skill.json`. Pasta mãe sem git: instala sem exclude.
 */
export class FsProjectSkillsAdapter implements ProjectSkillsGateway {
  public constructor(
    private readonly source: SkillSource,
    private readonly git: GitRunner,
    private readonly files: SharedFiles
  ) {}

  public async inspect(projectDirectory: string, name: string): Promise<InstalledSkillState> {
    const { dir } = await this.pathsOf(projectDirectory, name);
    const stat = await fs.lstat(dir).catch(() => null);
    if (!stat) {
      return { exists: false, marker: null, hash: null };
    }
    if (!stat.isDirectory()) {
      return { exists: true, marker: null, hash: null };
    }
    return { exists: true, marker: await readSkillMarker(dir, name), hash: await skillFolderHash(dir) };
  }

  public async install(projectDirectory: string, skill: CatalogSkill): Promise<void> {
    const paths = await this.pathsOf(projectDirectory, skill.name);
    const current = await this.inspect(projectDirectory, skill.name);
    if (current.exists && !current.marker) {
      throw new Error(`.claude/skills/${skill.name} já existe e não é do Bento: ela fica como está.`);
    }
    const claudeDir = path.join(paths.root, '.claude');
    await fs.mkdir(path.dirname(paths.dir), { recursive: true });
    await assertInsideProject(paths.root, paths.dir);
    const temp = path.join(claudeDir, `.bento-skill-${crypto.randomUUID()}`);
    try {
      await fs.cp(this.source.folderOf(skill.name), temp, { recursive: true });
      const hash = await skillFolderHash(temp);
      await fs.writeFile(path.join(temp, SKILL_MARKER_FILE), skillMarkerContent(skill.name, { version: skill.version, hash }), 'utf-8');
      await fs.rm(paths.dir, { recursive: true, force: true });
      await renameWithRetry(temp, paths.dir);
    } finally {
      await fs.rm(temp, { recursive: true, force: true });
    }
    await this.exclude(paths, 'add');
  }

  public async remove(projectDirectory: string, name: string): Promise<void> {
    const paths = await this.pathsOf(projectDirectory, name);
    const state = await this.inspect(projectDirectory, name);
    if (!state.marker) {
      throw new Error(`.claude/skills/${name} não tem a marca do Bento: ela fica como está.`);
    }
    await fs.rm(paths.dir, { recursive: true, force: true });
    await this.exclude(paths, 'remove');
  }

  public async linkInto(projectDirectory: string, directories: ReadonlyArray<string>): Promise<void> {
    const root = await fs.realpath(projectDirectory);
    for (const directory of directories) {
      const real = await fs.realpath(directory).catch(() => null);
      if (real !== null && real !== root) {
        // Melhor esforço: a worktree que não ganha o link continua funcionando, só sem a skill.
        await linkProjectSkills({ git: this.git, files: this.files }, root, real).catch(() => undefined);
      }
    }
  }

  private async pathsOf(projectDirectory: string, name: string): Promise<SkillPaths> {
    if (!isBentoSkillName(name)) {
      throw new Error(`Nome de skill do Bento inválido: ${name}`);
    }
    const root = await fs.realpath(projectDirectory);
    const dir = path.join(root, '.claude', 'skills', name);
    await assertInsideProject(root, dir);
    return { root, dir };
  }

  /** Entrada sem barra no fim: pega a pasta e também o link que uma worktree ganhar. */
  private async exclude(paths: SkillPaths, action: 'add' | 'remove'): Promise<void> {
    const repo = await this.repositoryOf(paths.root);
    if (!repo) {
      return;
    }
    const entry = `/${path.relative(repo.topLevel, paths.dir).split(path.sep).join('/')}`;
    await (action === 'add' ? addExcludeEntries(repo.commonGitDir, [entry]) : removeExcludeEntries(repo.commonGitDir, [entry]));
  }

  private async repositoryOf(root: string): Promise<{ readonly topLevel: string; readonly commonGitDir: string } | null> {
    try {
      const stdout = await this.git(root, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir']);
      const [topLevel, commonGitDir] = stdout.split('\n').map((line) => line.trim());
      if (!topLevel || !commonGitDir) {
        return null;
      }
      return { topLevel: await fs.realpath(topLevel), commonGitDir: path.resolve(root, commonGitDir) };
    } catch {
      return null;
    }
  }
}
