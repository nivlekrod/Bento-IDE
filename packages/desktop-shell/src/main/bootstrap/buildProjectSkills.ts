import {
  DeclineProjectSkillsUseCase,
  GetProjectSkillsUseCase,
  InstallProjectSkillsUseCase,
  type ProjectSkillsDeps,
  RemoveProjectSkillUseCase,
  type TaskTabRepository,
  type WorkspaceRepository
} from '@bento/core-domain';
import { FileSkillCatalogAdapter, FsProjectSkillsAdapter, JsonFileSkillsPromptRepository, ProjectSkillsIpcController } from '../features/project-skills';
import { JsonFileToolsSettingsRepository } from '../features/tools-settings';
import { resolveEnvOrConfigFile, resolveSkillsCatalogDir } from './bentoPaths';
import { systemGit, systemSharedFiles } from './systemGit';

/** Skills do Bento por projeto (R74): catálogo do app → `<projeto>/.claude/skills`, chip "Skills" e a pergunta da barra. */
export function buildProjectSkills(taskTabRepo: TaskTabRepository, workspaceRepo: WorkspaceRepository): ProjectSkillsIpcController {
  const catalog = new FileSkillCatalogAdapter(resolveSkillsCatalogDir());
  const settings = new JsonFileToolsSettingsRepository(resolveEnvOrConfigFile('BENTO_TOOLS_SETTINGS_PATH', 'tools-settings.json'));
  const deps: ProjectSkillsDeps = {
    tabs: taskTabRepo,
    workspaces: workspaceRepo,
    catalog,
    skills: new FsProjectSkillsAdapter(catalog, systemGit, systemSharedFiles),
    prompts: new JsonFileSkillsPromptRepository(resolveEnvOrConfigFile('BENTO_PROJECT_SKILLS_PATH', 'project-skills.json')),
    autoInstall: async () => (await settings.readOrDefault()).autoInstallSkills
  };
  return new ProjectSkillsIpcController({
    get: new GetProjectSkillsUseCase(deps),
    install: new InstallProjectSkillsUseCase(deps),
    remove: new RemoveProjectSkillUseCase(deps),
    decline: new DeclineProjectSkillsUseCase(deps)
  });
}
