import fs from 'node:fs/promises';
import path from 'node:path';
import { type FileWriters } from '../shared/fileWriters';
import { createWindowsFileWriters } from './windowsFileWriters';
import { type Env } from './windowsFolders';

const PROC = '/proc';
const SHELLS = new Set(['bash', 'zsh', 'sh', 'dash']);

async function openFiles(pid: string): Promise<string[]> {
  const folder = path.join(PROC, pid, 'fd');
  const names = await fs.readdir(folder).catch(() => [] as string[]);
  return Promise.all(names.map((name) => fs.readlink(path.join(folder, name)).catch(() => '')));
}

const linuxFileWriters: FileWriters = {
  shellsOf: async (files) => {
    const found = new Map<string, string>();
    const pids = files.length === 0 ? [] : (await fs.readdir(PROC).catch(() => [])).filter((name) => /^\d+$/.test(name));
    for (const pid of pids) {
      const name = (await fs.readFile(path.join(PROC, pid, 'comm'), 'utf8').catch(() => '')).trim();
      const links = SHELLS.has(name) ? await openFiles(pid) : [];
      // O link de arquivo já apagado termina em ` (deleted)`.
      for (const file of files.filter((item) => !found.has(item) && links.some((link) => link.startsWith(item)))) {
        found.set(file, (await fs.readFile(path.join(PROC, pid, 'cmdline'), 'utf8').catch(() => '')).replace(/\0/g, ' '));
      }
    }
    return found;
  }
};

export function createFileWriters(platform: NodeJS.Platform, env: Env): FileWriters {
  return platform === 'win32' ? createWindowsFileWriters(env) : linuxFileWriters;
}
