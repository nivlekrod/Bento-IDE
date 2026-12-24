import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectMode } from '@bento/test-support';
import { ElectronSafeStorageVaultAdapter } from './ElectronSafeStorageVaultAdapter';

/** Como o Electron no Windows: antes do `ready`, a cifra do sistema diz que não existe. */
const app = vi.hoisted(() => ({ ready: false }));
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => app.ready,
    encryptString: (text: string) => Buffer.from(`dpapi:${text}`),
    decryptString: (data: Buffer) => data.toString().replace('dpapi:', '')
  }
}));

let dir = '';
beforeEach(async () => {
  app.ready = false;
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-vault-'));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('cofre do sistema', () => {
  it('pedido feito antes de o app ficar pronto espera: a chave não cai na cifra temporária, que o próximo Bento não abre', async () => {
    const file = path.join(dir, 'vault.json');
    let becomeReady = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      becomeReady = () => {
        app.ready = true;
        resolve();
      };
    });
    const stored = new ElectronSafeStorageVaultAdapter(file, () => ready).storeSecret('acc', 'sk-teste');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await fs.readdir(dir)).toEqual([]);
    becomeReady();
    await stored;
    expect(await fs.readFile(file, 'utf-8')).toContain('"acc": "ss:');
    expectMode(file, 0o600);
    // Outro Bento (outra chave temporária) abre o que o sistema cifrou.
    expect(await new ElectronSafeStorageVaultAdapter(file, async () => undefined).readSecret('acc')).toBe('sk-teste');
  });

  it('ler antes de o app ficar pronto também espera, em vez de dizer que não há chave', async () => {
    const file = path.join(dir, 'vault.json');
    app.ready = true;
    await new ElectronSafeStorageVaultAdapter(file, async () => undefined).storeSecret('acc', 'sk-teste');
    app.ready = false;
    const late = new ElectronSafeStorageVaultAdapter(file, async () => void (app.ready = true));
    expect(await late.readSecret('acc')).toBe('sk-teste');
  });
});
