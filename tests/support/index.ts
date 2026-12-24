import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { type EnsureTerminalSessionRequest } from '@bento/core-domain';
import { describe, expect, it } from 'vitest';
import { findChromiumBinary } from '../../packages/desktop-shell/src/main/features/browser-preview/infrastructure/ChromiumLocator';
import { findPlaywrightFfmpeg } from '../../packages/desktop-shell/src/main/features/recordings/infrastructure/FfmpegGifAdapter';
import { browserPlacesFor } from '../../packages/desktop-shell/src/main/platform/browserPlaces';
import { locateGit } from '../../packages/desktop-shell/src/main/platform/gitBinary';
import { posixScript } from '../../packages/desktop-shell/src/main/features/task-tabs/infrastructure/posixSessionScript';
import { createClaudeHooks } from '../../packages/desktop-shell/src/main/platform/claudeHooks';
import { argumentLimit } from '../../packages/desktop-shell/src/main/platform/argumentLimit';
import { createProgramLookup } from '../../packages/desktop-shell/src/main/platform/programLookup';
import { createProcessTrees } from '../../packages/desktop-shell/src/main/platform/processTrees';
import { createRunningProcesses } from '../../packages/desktop-shell/src/main/platform/runningProcesses';
import { createSharedFiles } from '../../packages/desktop-shell/src/main/platform/sharedFiles';
import { createWorktreeRemover } from '../../packages/desktop-shell/src/main/platform/worktreeRemover';
import { type ClaudeHook } from '../../packages/desktop-shell/src/main/shared/claudeHooks';
import { type ProgramLookup } from '../../packages/desktop-shell/src/main/shared/programLookup';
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
export const testArgumentLimit = argumentLimit(process.platform);
export const testProgramLookup = (env: Record<string, string>, home: string): ProgramLookup => createProgramLookup(process.platform, env, home);
export const testClaudeHooks = createClaudeHooks(process.platform, process.env);
export const testRunningProcesses = createRunningProcesses(process.platform, process.env);
/** Navegador de verdade desta máquina, para os testes sem janela; null = o teste é pulado. */
export const findTestChromium = (): Promise<string | null> => findChromiumBinary(browserPlaces);
export const findTestFfmpeg = (): Promise<string | null> => findPlaywrightFfmpeg(browserPlaces);

/** O processo ainda roda? Zumbi do Linux (já saiu, falta alguém recolher) não conta. */
export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return onWindows || !/^\d+ \(.*\) Z /s.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf-8'));
  } catch {
    return false;
  }
}

/** Permissão do arquivo. O Windows só guarda o bit de escrita: lá, quem protege é a pasta do usuário (R15). */
export function expectMode(target: string, mode: number): void {
  const kept = onWindows ? 0o200 : 0o777;
  expect(fs.statSync(target).mode & kept).toBe(mode & kept);
}

/** Roda o hook como o Claude Code: com `args`, o programa direto; sem, `sh -c`. JSON na entrada padrão. */
export function runClaudeHook(hook: ClaudeHook, payload: unknown): Promise<{ code: number; stdout: string; stderr: string; ms: number }> {
  const started = Date.now();
  const [program, args] = hook.args ? [hook.command, hook.args] : ['/bin/sh', ['-c', hook.command]];
  return new Promise((resolve) => {
    const child = execFile(program, [...args], { windowsHide: true }, (error, stdout, stderr) => {
      resolve({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr, ms: Date.now() - started });
    });
    child.stdin?.end(JSON.stringify(payload));
  });
}

export type PosixSession = Omit<EnsureTerminalSessionRequest, 'command'> & { readonly command?: string };

/** O pedido de sessão com o comando já no texto de `sh` que o tmux recebe. */
export function posixSession({ command, ...request }: EnsureTerminalSessionRequest): PosixSession {
  return command ? { ...request, command: posixScript(command) } : request;
}
