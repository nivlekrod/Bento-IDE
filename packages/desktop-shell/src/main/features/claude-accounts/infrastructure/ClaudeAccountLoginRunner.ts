import fs from 'node:fs/promises';
import path from 'node:path';
import { type ClaudeLoginGateway, type ClaudeLoginResult, withoutEnvVariable } from '@bento/core-domain';
import { type LoginTerminal } from '../../../shared/loginTerminal';

export interface ClaudeLoginDeps {
  readonly findBinary: (binaryName: string) => Promise<string | null>;
  readonly terminal: LoginTerminal;
  /** Ambiente do Bento, de onde sai o da janela (sem a chave de API e com a pasta da conta). */
  readonly env: Readonly<Record<string, string | undefined>>;
}

export class ClaudeAccountLoginRunner implements ClaudeLoginGateway {
  public constructor(
    private readonly accountsRootDir: string,
    private readonly deps: ClaudeLoginDeps
  ) {}

  public resolveAccountConfigDir(accountId: string): string {
    return path.join(this.accountsRootDir, accountId);
  }

  public async isAccountAuthenticated(configDir: string): Promise<boolean> {
    try {
      const entries = await fs.readdir(configDir);
      const jsonCandidates = entries.filter((name) => name.endsWith('.json'));
      for (const fileName of jsonCandidates) {
        const stats = await fs.stat(path.join(configDir, fileName));
        if (stats.isFile() && stats.size > 2) {
          return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  }

  public async launchInteractiveLogin(configDir: string): Promise<ClaudeLoginResult> {
    await fs.mkdir(configDir, { recursive: true, mode: 0o700 });

    const claudeBin = await this.deps.findBinary('claude');
    if (!claudeBin) {
      return {
        launched: false,
        message: `Diretório isolado criado em "${configDir}". Instale o Claude Code CLI (@anthropic-ai/claude-code) e execute: ${this.deps.terminal.manualCommand(configDir, 'claude')}`
      };
    }

    const env = { ...withoutEnvVariable(this.deps.env, 'ANTHROPIC_API_KEY'), CLAUDE_CONFIG_DIR: configDir };
    const terminal = await this.deps.terminal.open({ configDir, claudeBin, env });
    if (!terminal) {
      return {
        launched: false,
        message: `Nenhum terminal gráfico encontrado. Execute manualmente no seu terminal: ${this.deps.terminal.manualCommand(configDir, claudeBin)}`
      };
    }
    return {
      launched: true,
      message: `Terminal interativo aberto (${terminal}) para login OAuth em "${configDir}" (ANTHROPIC_API_KEY removida).`
    };
  }
}
