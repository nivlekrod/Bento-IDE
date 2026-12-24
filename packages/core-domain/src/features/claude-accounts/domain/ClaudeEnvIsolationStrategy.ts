import { err, ok, type Result } from '../../../shared';
import { SecretNotFoundError } from './ClaudeAccountErrors';
import { type ClaudeAccountProfile, type ClaudeAuthKind } from './ClaudeAccountProfile';

export interface SecretLookup {
  readSecret(accountId: string): Promise<string | null>;
}

export interface IsolatedExecutionEnv {
  readonly env: Readonly<Record<string, string>>;
  readonly removedKeys: ReadonlyArray<string>;
}

export interface ClaudeEnvIsolationStrategy {
  readonly authKind: ClaudeAuthKind;
  buildEnv(
    profile: ClaudeAccountProfile,
    baseEnv: Readonly<Record<string, string | undefined>>,
    secretLookup: SecretLookup
  ): Promise<Result<IsolatedExecutionEnv, SecretNotFoundError>>;
}

/**
 * O ambiente sem a variável, escrita em maiúsculas ou não: no Windows `Anthropic_Api_Key` é a mesma
 * variável, e deixá-la passar daria a chave de API para uma conta de login.
 */
export function withoutEnvVariable(
  baseEnv: Readonly<Record<string, string | undefined>>,
  name: string
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value !== undefined && key.toUpperCase() !== name) {
      result[key] = value;
    }
  }
  return result;
}

export class OAuthConfigDirStrategy implements ClaudeEnvIsolationStrategy {
  public readonly authKind = 'oauth_cli' as const;

  public async buildEnv(
    profile: ClaudeAccountProfile,
    baseEnv: Readonly<Record<string, string | undefined>>
  ): Promise<Result<IsolatedExecutionEnv, SecretNotFoundError>> {
    const env = withoutEnvVariable(baseEnv, 'ANTHROPIC_API_KEY');
    if (profile.configDir) {
      env['CLAUDE_CONFIG_DIR'] = profile.configDir;
    }

    return ok({
      env,
      removedKeys: ['ANTHROPIC_API_KEY']
    });
  }
}

export class ApiTokenEnvStrategy implements ClaudeEnvIsolationStrategy {
  public readonly authKind = 'api_token' as const;

  public async buildEnv(
    profile: ClaudeAccountProfile,
    baseEnv: Readonly<Record<string, string | undefined>>,
    secretLookup: SecretLookup
  ): Promise<Result<IsolatedExecutionEnv, SecretNotFoundError>> {
    const apiKey = await secretLookup.readSecret(profile.id);
    if (!apiKey) {
      return err(new SecretNotFoundError(profile.id));
    }

    const env = withoutEnvVariable(baseEnv, 'CLAUDE_CONFIG_DIR');
    env['ANTHROPIC_API_KEY'] = apiKey;

    return ok({
      env,
      removedKeys: ['CLAUDE_CONFIG_DIR']
    });
  }
}

export class ClaudeEnvStrategyRegistry {
  private readonly strategies = new Map<ClaudeAuthKind, ClaudeEnvIsolationStrategy>();

  public constructor(strategies: ReadonlyArray<ClaudeEnvIsolationStrategy>) {
    for (const strategy of strategies) {
      this.strategies.set(strategy.authKind, strategy);
    }
  }

  public static createDefault(): ClaudeEnvStrategyRegistry {
    return new ClaudeEnvStrategyRegistry([
      new OAuthConfigDirStrategy(),
      new ApiTokenEnvStrategy()
    ]);
  }

  public resolve(authKind: ClaudeAuthKind): ClaudeEnvIsolationStrategy {
    const strategy = this.strategies.get(authKind);
    if (!strategy) {
      throw new Error(`Estratégia de ambiente Claude não registrada para "${authKind}".`);
    }
    return strategy;
  }
}
