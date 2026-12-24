import os from 'node:os';
import path from 'node:path';
import { type DataDirectories, dataDirectoriesFor } from '../platform/dataDirectories';
import { isPackagedApp } from '../shared/nodeRuntime';

function directories(): DataDirectories {
  return dataDirectoriesFor(process.platform, process.env, os.homedir());
}

function override(envKey: string): string | null {
  return process.env[envKey]?.trim() || null;
}

export function resolveEnvOrConfigFile(envKey: string, fileName: string): string {
  return override(envKey) ?? path.join(directories().config, fileName);
}

/** Perfis temporários do navegador de cada aba. */
export function resolveBrowserProfileRoot(): string {
  return override('BENTO_BROWSER_DIR') ?? path.join(directories().profiles, 'browser');
}

/** Worktrees que o Bento cria fora da pasta do projeto. */
export function resolveWorktreesRoot(): string {
  return override('BENTO_WORKTREES_DIR') ?? directories().worktrees;
}

export function resolveTheiaAppDir(): string {
  const overrideDir = override('BENTO_THEIA_APP_DIR');
  if (overrideDir) {
    return overrideDir;
  }
  if (isPackagedApp()) {
    // electron-builder copia o `lib/` do Theia (backend empacotado + frontend) para resources/theia.
    return path.join(process.resourcesPath, 'theia');
  }
  return path.resolve(__dirname, '../../../ide-workbench/app-browser');
}

/** Catálogo de skills do Bento (R74): arquivo de verdade, fora do app.asar, copiado para o projeto ao instalar. */
export function resolveSkillsCatalogDir(): string {
  const overrideDir = override('BENTO_SKILLS_CATALOG_DIR');
  if (overrideDir) {
    return overrideDir;
  }
  if (isPackagedApp()) {
    // electron-builder copia `resources/skills` para resources/skills (extraResources).
    return path.join(process.resourcesPath, 'skills');
  }
  return path.resolve(__dirname, '../../resources/skills');
}

export interface BentoPaths {
  readonly logPath: string;
  readonly registryPath: string;
  readonly tabsPath: string;
  readonly claudeAccountsPath: string;
  readonly vaultPath: string;
  readonly claudeProfilesRoot: string;
}

/** Caminhos de dados do app: variável de ambiente `BENTO_*` ou arquivo na pasta de config. */
export function resolveBentoPaths(): BentoPaths {
  return {
    logPath: resolveEnvOrConfigFile('BENTO_LOG_PATH', path.join('logs', 'bento-error.jsonl')),
    registryPath: resolveEnvOrConfigFile('BENTO_REGISTRY_PATH', 'registry.json'),
    tabsPath: resolveEnvOrConfigFile('BENTO_TABS_PATH', 'tabs.json'),
    claudeAccountsPath: resolveEnvOrConfigFile('BENTO_CLAUDE_ACCOUNTS_PATH', 'claude-accounts.json'),
    vaultPath: resolveEnvOrConfigFile('BENTO_VAULT_PATH', 'vault.json'),
    claudeProfilesRoot: override('BENTO_CLAUDE_ACCOUNTS_DIR') ?? path.join(directories().profiles, 'claude-accounts')
  };
}
