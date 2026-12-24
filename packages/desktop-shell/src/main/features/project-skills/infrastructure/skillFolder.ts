import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { type InstalledSkillMarker } from '@bento/core-domain';
import { comparableText } from '../../../shared/comparableText';

/** Marca do Bento dentro da pasta da skill instalada: sem ela, a pasta não é do Bento. */
export const SKILL_MARKER_FILE = '.bento-skill.json';

const markerSchema = z.object({
  managedBy: z.literal('bento'),
  name: z.string(),
  version: z.number().int().nonnegative(),
  hash: z.string().min(1)
});

async function collect(root: string, relative: string, into: string[]): Promise<void> {
  const entries = await fs.readdir(path.join(root, relative), { withFileTypes: true });
  for (const entry of entries) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if (rel === SKILL_MARKER_FILE) {
      continue;
    }
    if (entry.isDirectory()) {
      await collect(root, rel, into);
    } else {
      into.push(rel);
    }
  }
}

/** Link dentro da pasta entra pelo destino (nunca é seguido): o hash nunca lê fora dela. */
async function entryDigest(root: string, rel: string): Promise<string> {
  const full = path.join(root, rel);
  const stat = await fs.lstat(full);
  if (stat.isSymbolicLink()) {
    return `link:${await fs.readlink(full)}`;
  }
  return crypto.createHash('sha256').update(comparableText(await fs.readFile(full))).digest('hex');
}

/** Hash do conteúdo da pasta (caminhos em ordem + conteúdo), sem a marca do Bento. */
export async function skillFolderHash(folder: string): Promise<string> {
  const files: string[] = [];
  await collect(folder, '', files);
  const hash = crypto.createHash('sha256');
  for (const rel of files.sort()) {
    hash.update(`${rel}\0${await entryDigest(folder, rel)}\0`);
  }
  return hash.digest('hex');
}

export async function readSkillMarker(folder: string, name: string): Promise<InstalledSkillMarker | null> {
  const raw = await fs.readFile(path.join(folder, SKILL_MARKER_FILE), 'utf-8').catch(() => null);
  if (raw === null) {
    return null;
  }
  try {
    const marker = markerSchema.parse(JSON.parse(raw));
    return marker.name === name ? { version: marker.version, hash: marker.hash } : null;
  } catch {
    return null;
  }
}

export function skillMarkerContent(name: string, marker: InstalledSkillMarker): string {
  return `${JSON.stringify({ managedBy: 'bento', name, version: marker.version, hash: marker.hash }, null, 2)}\n`;
}
