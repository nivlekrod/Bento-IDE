import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { safeStorage } from 'electron';
import { type SecretVaultGateway } from '@bento/core-domain';
import {
  type EncryptedVaultFile,
  encryptedVaultFileSchema
} from './ClaudeAccountRegistrySchema';
import { isFileNotFound } from '../../../shared/fsErrors';
import { writeJsonAtomically } from '../../../shared/jsonFile';

export class ElectronSafeStorageVaultAdapter implements SecretVaultGateway {
  private readonly fallbackKey = crypto.randomBytes(32);

  /**
   * `whenReady`: no Windows a cifra do sistema (DPAPI) só responde com o app pronto. Antes disso a
   * chave cairia na cifra temporária, que só este processo abre.
   */
  public constructor(
    private readonly vaultFilePath: string,
    private readonly whenReady: () => Promise<unknown>
  ) {}

  public async storeSecret(accountId: string, secretValue: string): Promise<void> {
    const data = await this.readVault();
    const encrypted = this.encrypt(secretValue);
    await writeJsonAtomically(this.vaultFilePath, {
      version: 1,
      entries: { ...data.entries, [accountId]: encrypted }
    } satisfies EncryptedVaultFile);
  }

  public async readSecret(accountId: string): Promise<string | null> {
    const data = await this.readVault();
    const cipherText = data.entries[accountId];
    if (!cipherText) {
      return null;
    }
    return this.decrypt(cipherText);
  }

  public async deleteSecret(accountId: string): Promise<void> {
    const data = await this.readVault();
    if (!(accountId in data.entries)) {
      return;
    }
    const nextEntries = { ...data.entries };
    delete nextEntries[accountId];
    await writeJsonAtomically(this.vaultFilePath, { version: 1, entries: nextEntries } satisfies EncryptedVaultFile);
  }

  private encrypt(plainText: string): string {
    if (this.canUseElectronSafeStorage()) {
      return `ss:${safeStorage.encryptString(plainText).toString('base64')}`;
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.fallbackKey, iv);
    const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `aes:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  private decrypt(payload: string): string | null {
    if (payload.startsWith('ss:') && this.canUseElectronSafeStorage()) {
      const buffer = Buffer.from(payload.slice(3), 'base64');
      return safeStorage.decryptString(buffer);
    }
    if (payload.startsWith('aes:')) {
      const parts = payload.slice(4).split(':');
      if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
        return null;
      }
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        this.fallbackKey,
        Buffer.from(parts[0], 'base64')
      );
      decipher.setAuthTag(Buffer.from(parts[1], 'base64'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(parts[2], 'base64')),
        decipher.final()
      ]);
      return decrypted.toString('utf8');
    }
    return null;
  }

  private canUseElectronSafeStorage(): boolean {
    try {
      return typeof safeStorage?.isEncryptionAvailable === 'function' &&
        safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  private async readVault(): Promise<EncryptedVaultFile> {
    await this.whenReady();
    try {
      const raw = await fs.readFile(this.vaultFilePath, 'utf-8');
      return encryptedVaultFileSchema.parse(JSON.parse(raw));
    } catch (error: unknown) {
      if (isFileNotFound(error)) {
        return { version: 1, entries: {} };
      }
      throw error;
    }
  }
}
