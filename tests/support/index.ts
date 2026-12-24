import fs from 'node:fs';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { findChromiumBinary } from '../../packages/desktop-shell/src/main/features/browser-preview/infrastructure/ChromiumLocator';
import { findPlaywrightFfmpeg } from '../../packages/desktop-shell/src/main/features/recordings/infrastructure/FfmpegGifAdapter';
import { browserPlacesFor } from '../../packages/desktop-shell/src/main/platform/browserPlaces';
import { locateGit } from '../../packages/desktop-shell/src/main/platform/gitBinary';
import { createProcessTrees } from '../../packages/desktop-shell/src/main/platform/processTrees';
import { createSharedFiles } from '../../packages/desktop-shell/src/main/platform/sharedFiles';
import { createWorktreeRemover } from '../../packages/desktop-shell/src/main/platform/worktreeRemover';
import { createGitRunner } from '../../packages/desktop-shell/src/main/shared/gitRunner';

const onWindows = process.platform === 'win32';
const outsideWindows = { it: it.skipIf(onWindows), describe: describe.skipIf(onWindows) };

/** Regra que só existe no Windows (NTFS, junction, unidade); o motivo fica no próprio teste (FF-83). */
export function windowsOnly(_reason: string): typeof outsideWindows {
  return { it: it.skipIf(!onWindows), describe: describe.skipIf(!onWindows) };
}

/** O comportamento não existe no Windows (tmux, /proc, modo 0600): o motivo fica no próprio teste (FF-83). */
export function linuxOnly(_reason: string): typeof outsideWindows {
  return outsideWindows;
}

/** Vai existir no Windows, num marco do PLANO-port-windows; a contagem por marco só diminui (FF-83). */
export function windowsPending(_milestone: 'M2' | 'M3' | 'M4' | 'M5', _what: string): typeof outsideWindows {
  return outsideWindows;
}

export const GIT_BINARY = locateGit(process.platform, process.env);
export const testGit = createGitRunner(GIT_BINARY);
export const testSharedFiles = createSharedFiles(process.platform);
export const testWorktreeRemover = createWorktreeRemover(process.platform, testGit);

const browserPlaces = browserPlacesFor(process.platform, process.env, os.homedir());
export const testProcessTrees = createProcessTrees(process.platform, process.env);
/** Navegador de verdade desta máquina, para os testes sem janela; null = o teste é pulado. */
export const findTestChromium = (): Promise<string | null> => findChromiumBinary(browserPlaces);
export const findTestFfmpeg = (): Promise<string | null> => findPlaywrightFfmpeg(browserPlaces);

/** Permissão do arquivo. O Windows só guarda o bit de escrita: lá, quem protege é a pasta do usuário (R15). */
export function expectMode(target: string, mode: number): void {
  const kept = onWindows ? 0o200 : 0o777;
  expect(fs.statSync(target).mode & kept).toBe(mode & kept);
}
