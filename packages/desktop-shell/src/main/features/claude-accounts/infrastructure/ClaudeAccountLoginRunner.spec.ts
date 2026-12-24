import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type LoginTerminal, type LoginTerminalRequest } from '../../../shared/loginTerminal';
import { ClaudeAccountLoginRunner } from './ClaudeAccountLoginRunner';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  );
});

describe('ClaudeAccountLoginRunner (Terminal Interativo OAuth)', () => {
  const noTerminal: LoginTerminal = { open: async () => null, manualCommand: (configDir, claude) => `comando ${configDir} ${claude}` };

  it('abre terminal interativo com CLAUDE_CONFIG_DIR isolado e sem ANTHROPIC_API_KEY, em qualquer caixa', async () => {
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-login-test-'));
    tempDirs.push(rootDir);
    const requests: LoginTerminalRequest[] = [];
    const env = { PATH: '/usr/bin', ANTHROPIC_API_KEY: 'sk-ant-should-be-stripped', Anthropic_Api_Key: 'sk-ant-outra' };
    const runner = new ClaudeAccountLoginRunner(rootDir, {
      findBinary: async (bin) => (bin === 'claude' ? '/usr/local/bin/claude' : null),
      terminal: { ...noTerminal, open: async (request) => (requests.push(request), 'kitty') },
      env
    });

    const configDir = runner.resolveAccountConfigDir('acc-corp');
    const result = await runner.launchInteractiveLogin(configDir);

    expect(result.launched).toBe(true);
    expect(result.message).toContain('kitty');
    expect(requests).toEqual([{ configDir, claudeBin: '/usr/local/bin/claude', env: { PATH: '/usr/bin', CLAUDE_CONFIG_DIR: configDir } }]);
    expect((await fs.stat(configDir)).isDirectory()).toBe(true);
  });

  it('retorna orientação clara quando claude CLI não está instalado ou não há terminal', async () => {
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-login-missing-'));
    tempDirs.push(rootDir);
    const configDir = path.join(rootDir, 'acc-1');

    const missing = await new ClaudeAccountLoginRunner(rootDir, { findBinary: async () => null, terminal: noTerminal, env: {} }).launchInteractiveLogin(configDir);
    expect(missing.launched).toBe(false);
    expect(missing.message).toContain('Instale o Claude Code');
    expect(missing.message).toContain(`comando ${configDir} claude`);

    const windowless = await new ClaudeAccountLoginRunner(rootDir, { findBinary: async () => '/b/claude', terminal: noTerminal, env: {} }).launchInteractiveLogin(configDir);
    expect(windowless).toEqual({ launched: false, message: expect.stringContaining(`comando ${configDir} /b/claude`) });
  });

  it('detecta corretamente quando o perfil OAuth possui credenciais gravadas', async () => {
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-login-status-'));
    tempDirs.push(rootDir);

    const runner = new ClaudeAccountLoginRunner(rootDir, { findBinary: async () => null, terminal: noTerminal, env: {} });
    const configDir = runner.resolveAccountConfigDir('acc-oauth');

    expect(await runner.isAccountAuthenticated(configDir)).toBe(false);

    await fs.mkdir(configDir, { recursive: true });
    expect(await runner.isAccountAuthenticated(configDir)).toBe(false);

    await fs.writeFile(
      path.join(configDir, '.credentials.json'),
      JSON.stringify({ claudeAiOauth: { accessToken: 'tok-valid' } }),
      'utf-8'
    );
    expect(await runner.isAccountAuthenticated(configDir)).toBe(true);
  });
});
