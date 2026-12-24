import crypto from 'node:crypto';
import { type Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { renameWithRetry } from './renameWithRetry';

/** Grava JSON sem deixar arquivo pela metade: temporário 0600 na mesma pasta (0700) e rename. */
export async function writeJsonAtomically(filePath: string, payload: unknown): Promise<void> {
  await writeJsonAtomicallyWithStats(filePath, payload);
}

/** Como `writeJsonAtomically`, devolvendo o stat do arquivo gravado (o rename mantém inode e data). */
export async function writeJsonAtomicallyWithStats(filePath: string, payload: unknown): Promise<Stats> {
  const parentDir = path.dirname(filePath);
  await fs.mkdir(parentDir, { recursive: true, mode: 0o700 });
  const tempPath = path.join(parentDir, `.${path.basename(filePath)}.${crypto.randomUUID()}.tmp`);
  try {
    await fs.writeFile(tempPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf-8', mode: 0o600 });
    const written = await fs.stat(tempPath);
    await renameWithRetry(tempPath, filePath);
    return written;
  } catch (error: unknown) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}
