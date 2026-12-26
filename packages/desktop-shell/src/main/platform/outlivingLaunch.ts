import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FOLDER_LIMIT_MS, removeTree, whileHeld } from '../shared/heldFiles';
import { launchInPlace, type OutlivingLaunch, type ProcessLike, resolveNodeRuntime } from '../shared/nodeRuntime';
import { dataDirectoriesFor } from './dataDirectories';
import { type Env } from './windowsFolders';

/** O que o executável do Electron abre ao rodar só como Node. */
const ELECTRON_FILES = ['ffmpeg.dll', 'icudtl.dat', 'snapshot_blob.bin', 'v8_context_snapshot.bin'];
/** Outro nome: o instalador encerra os processos chamados `bento-ide.exe`. */
const NODE_FILE = 'bento-node.exe';

/** Aparece inteira ou não aparece: copia ao lado e troca o nome no fim. */
async function copyRuntime(execPath: string, target: string): Promise<void> {
  const app = path.dirname(execPath);
  const fresh = `${target}.${process.pid}`;
  try {
    await fs.mkdir(fresh, { recursive: true });
    // Espera todas, mesmo com falha: a que ainda corresse recriaria a pasta depois de apagada.
    const copies = await Promise.allSettled([
      fs.copyFile(execPath, path.join(fresh, NODE_FILE)),
      ...ELECTRON_FILES.map((name) => fs.copyFile(path.join(app, name), path.join(fresh, name))),
      fs.cp(path.join(app, 'resources', 'app.asar.unpacked'), path.join(fresh, 'app'), { recursive: true })
    ]);
    const failed = copies.find((copy) => copy.status === 'rejected');
    if (failed) {
      throw failed.reason;
    }
    // O antivírus lê a cópia assim que ela nasce, e pasta com arquivo aberto dentro não troca de nome.
    await whileHeld(() => fs.rename(fresh, target), FOLDER_LIMIT_MS);
  } catch (error: unknown) {
    await removeTree(fresh);
    throw error;
  }
}

/** O Windows não deixa abrir para escrita um programa que está rodando. */
async function isInUse(folder: string): Promise<boolean> {
  try {
    await (await fs.open(path.join(folder, NODE_FILE), 'r+')).close();
    return false;
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

async function removeUnused(root: string, current: string): Promise<void> {
  for (const name of await fs.readdir(root)) {
    const folder = path.join(root, name);
    if (name !== current && !(await isInUse(folder))) {
      await removeTree(folder);
    }
  }
}

/**
 * O instalador do Windows encerra tudo o que roda da pasta do Bento, e o Portable apaga a dele ao fechar.
 * Quem precisa continuar (sessões de terminal, MCP do navegador) roda de uma cópia por versão em
 * `%LOCALAPPDATA%\bento\runtime`; a de uma versão antiga sai quando ninguém mais a usa.
 */
export function createOutlivingLaunch(platform: NodeJS.Platform, env: Env, proc: ProcessLike = process): OutlivingLaunch {
  const node = resolveNodeRuntime(proc);
  if (platform !== 'win32' || node.command !== proc.execPath) {
    return launchInPlace(proc);
  }
  const asar = path.join(path.dirname(proc.execPath), 'resources', 'app.asar');
  const root = path.join(dataDirectoriesFor(platform, env, os.homedir()).profiles, 'runtime');
  const prepare = async (): Promise<string> => {
    const { version } = JSON.parse(await fs.readFile(path.join(asar, 'package.json'), 'utf8')) as { readonly version: string };
    const target = path.join(root, version);
    await fs.access(path.join(target, NODE_FILE)).catch(() => copyRuntime(proc.execPath, target));
    void removeUnused(root, version).catch(() => undefined);
    return target;
  };
  let ready: Promise<string> | null = null;
  return async (file) => {
    try {
      const target = await (ready ??= prepare());
      return { command: path.join(target, NODE_FILE), env: node.env, file: path.join(target, 'app', path.relative(asar, file)) };
    } catch {
      // Disco cheio, por exemplo: o terminal abre assim mesmo, só não atravessa uma atualização (R55).
      ready = null;
      return launchInPlace(proc)(file);
    }
  };
}
