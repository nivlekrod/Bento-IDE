import { describe, expect, it } from 'vitest';
import {
  ClaudeAccountLabel,
  ClaudeAccountProfile,
  ClaudeEnvStrategyRegistry
} from '@bento/core-domain';

describe('FF-04: Segurança e Isolamento Multi-Conta Claude (CLAUDE_CONFIG_DIR vs API Key)', () => {
  it('perfis OAuth SEMPRE removem ANTHROPIC_API_KEY e isolam CLAUDE_CONFIG_DIR por conta', async () => {
    const registry = ClaudeEnvStrategyRegistry.createDefault();
    const labelA = ClaudeAccountLabel.create('Claude Empresa');
    const labelB = ClaudeAccountLabel.create('Claude Pro Pessoal');
    expect(labelA.ok && labelB.ok).toBe(true);
    if (!labelA.ok || !labelB.ok) {
      return;
    }

    const accountA = ClaudeAccountProfile.create({
      id: 'acc-corp',
      label: labelA.value,
      authKind: 'oauth_cli',
      configDir: '/home/user/.config/bento/claude-accounts/acc-corp'
    });
    const accountB = ClaudeAccountProfile.create({
      id: 'acc-personal',
      label: labelB.value,
      authKind: 'oauth_cli',
      configDir: '/home/user/.config/bento/claude-accounts/acc-personal'
    });

    const dirtyBaseEnv = {
      PATH: '/usr/bin',
      ANTHROPIC_API_KEY: 'sk-ant-should-never-leak-into-oauth',
      // No Windows o nome não diferencia maiúsculas: é a mesma variável para o Claude.
      Anthropic_Api_Key: 'sk-ant-should-never-leak-into-oauth'
    };
    const emptyLookup = { readSecret: async () => null };

    const strategy = registry.resolve('oauth_cli');
    const envA = await strategy.buildEnv(accountA, dirtyBaseEnv, emptyLookup);
    const envB = await strategy.buildEnv(accountB, dirtyBaseEnv, emptyLookup);

    expect(envA.ok && envB.ok).toBe(true);
    if (!envA.ok || !envB.ok) {
      return;
    }

    expect(JSON.stringify([envA.value.env, envB.value.env])).not.toContain('sk-ant');
    expect(envA.value.env['ANTHROPIC_API_KEY']).toBeUndefined();
    expect(envB.value.env['ANTHROPIC_API_KEY']).toBeUndefined();
    expect(envA.value.env['CLAUDE_CONFIG_DIR']).toBe(
      '/home/user/.config/bento/claude-accounts/acc-corp'
    );
    expect(envB.value.env['CLAUDE_CONFIG_DIR']).toBe(
      '/home/user/.config/bento/claude-accounts/acc-personal'
    );
    expect(envA.value.env['CLAUDE_CONFIG_DIR']).not.toBe(envB.value.env['CLAUDE_CONFIG_DIR']);
  });

  it('snapshot serializável de perfil API Token nunca contém o segredo da chave', () => {
    const label = ClaudeAccountLabel.create('Token API');
    expect(label.ok).toBe(true);
    if (!label.ok) {
      return;
    }

    const tokenProfile = ClaudeAccountProfile.create({
      id: 'acc-token',
      label: label.value,
      authKind: 'api_token',
      configDir: null
    });

    const serialized = JSON.stringify(tokenProfile.toSnapshot());
    expect(serialized).not.toContain('sk-ant-');
    expect(serialized).not.toContain('apiToken');
  });
});
