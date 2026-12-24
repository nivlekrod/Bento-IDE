import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ClaudeAccountLabel,
  ClaudeAccountProfile
} from '@bento/core-domain';
import { ElectronSafeStorageVaultAdapter } from './ElectronSafeStorageVaultAdapter';
import { JsonFileClaudeAccountRepository } from './JsonFileClaudeAccountRepository';

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => false
  }
}));

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  );
});

describe('JsonFileClaudeAccountRepository & Vault (Integração em Disco)', () => {
  it('persiste contas/bindings atomicamente e nunca grava API Token em texto puro no disco', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-claude-acc-test-'));
    tempDirs.push(dir);
    const accountsPath = path.join(dir, 'claude-accounts.json');
    const vaultPath = path.join(dir, 'vault.json');

    const repo = new JsonFileClaudeAccountRepository(accountsPath);
    const vault = new ElectronSafeStorageVaultAdapter(vaultPath, async () => undefined);

    const labelRes = ClaudeAccountLabel.create('Token Pessoal');
    if (!labelRes.ok) {
      throw new Error('Label inválida no teste');
    }

    const secretToken = 'sk-ant-api03-super-secret-value-999';
    await vault.storeSecret('acc-1', secretToken);
    await repo.save(
      ClaudeAccountProfile.create({
        id: 'acc-1',
        label: labelRes.value,
        authKind: 'api_token',
        configDir: null
      })
    );
    await repo.setDefaultAccountId('ws-falcon', 'acc-1');

    const accountsRaw = await fs.readFile(accountsPath, 'utf-8');
    const vaultRaw = await fs.readFile(vaultPath, 'utf-8');
    expect(accountsRaw).not.toContain(secretToken);
    expect(vaultRaw).not.toContain(secretToken);

    expect(await vault.readSecret('acc-1')).toBe(secretToken);
    expect(await repo.getDefaultAccountId('ws-falcon')).toBe('acc-1');

    await repo.clearAccountBindings('acc-1');
    await vault.deleteSecret('acc-1');
    await repo.delete('acc-1');

    expect(await vault.readSecret('acc-1')).toBeNull();
    expect(await repo.findAll()).toHaveLength(0);
  });
});
