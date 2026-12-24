import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { windowsPending } from '@bento/test-support';
import { cliCapabilities, isOlderVersion, parseClaudeVersion, readClaudeVersion } from './claudeCliVersion';

describe('versão mínima do Claude Code', () => {
  it('lê a versão da saída do --version e compara número a número', () => {
    expect(parseClaudeVersion('2.1.354 (Claude Code)\n')).toBe('2.1.354');
    expect(parseClaudeVersion('erro')).toBeNull();
    expect(isOlderVersion('2.1.99', '2.1.353')).toBe(true);
    expect(isOlderVersion('2.2.0', '2.1.353')).toBe(false);
    expect(isOlderVersion('2.1.353', '2.1.353')).toBe(false);
  });

  it('em dia: regras por parâmetro; antiga: sem regras e com aviso; desconhecida: sem regras e sem aviso', () => {
    expect(cliCapabilities('2.1.354')).toEqual({ paramRules: true, outdated: null });
    expect(cliCapabilities('2.1.352')).toEqual({ paramRules: false, outdated: '2.1.352' });
    expect(cliCapabilities(null)).toEqual({ paramRules: false, outdated: null });
  });

  windowsPending('M3', 'claude falso é um script sh').it('roda o binário de verdade; binário que falha dá null', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-claude-version-'));
    const fake = path.join(dir, 'claude');
    fs.writeFileSync(fake, '#!/bin/sh\necho "2.1.360 (Claude Code)"\n', { mode: 0o755 });
    const broken = path.join(dir, 'quebrado');
    fs.writeFileSync(broken, '#!/bin/sh\nexit 3\n', { mode: 0o755 });
    expect(await readClaudeVersion(fake)).toBe('2.1.360');
    expect(await readClaudeVersion(broken)).toBeNull();
    expect(await readClaudeVersion(path.join(dir, 'nao-existe'))).toBeNull();
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});
