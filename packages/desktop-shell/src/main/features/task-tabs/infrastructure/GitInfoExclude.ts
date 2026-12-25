import fs from 'node:fs/promises';
import path from 'node:path';
import { readIfExists } from '../../../shared/heldFiles';

/** Acrescenta linhas ao `info/exclude` (compartilhado por todas as worktrees), sem duplicar. */
export async function addExcludeEntries(
  commonGitDir: string,
  entries: ReadonlyArray<string>
): Promise<void> {
  const excludePath = path.join(commonGitDir, 'info', 'exclude');
  await fs.mkdir(path.dirname(excludePath), { recursive: true });
  const existing = (await readIfExists(excludePath)) ?? '';
  const existingLines = new Set(existing.split('\n').map((line) => line.trim()));
  const missing = entries.filter((entry) => !existingLines.has(entry));
  if (missing.length === 0) {
    return;
  }
  const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
  await fs.appendFile(excludePath, `${prefix}${missing.join('\n')}\n`, 'utf-8');
}

/** Remove apenas as linhas exatas informadas (as que o Bento adicionou). */
export async function removeExcludeEntries(
  commonGitDir: string,
  entries: ReadonlyArray<string>
): Promise<void> {
  const excludePath = path.join(commonGitDir, 'info', 'exclude');
  const existing = (await readIfExists(excludePath)) ?? '';
  if (existing.length === 0) {
    return;
  }
  const drop = new Set(entries);
  const kept = existing.split('\n').filter((line) => !drop.has(line.trim()));
  await fs.writeFile(excludePath, kept.join('\n'), 'utf-8');
}
