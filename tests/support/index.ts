import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { type EnsureTerminalSessionRequest } from '@bento/core-domain';
import { type OutputFile } from 'esbuild';
import { describe, expect, it, vi } from 'vitest';
import { type SessionSystem } from '../../packages/desktop-shell/src/main/bootstrap/sessionSystem';
import { sessionAddressOf } from '../../packages/desktop-shell/src/main/features/session-service/infrastructure/sessionAddress';
import { SessionServiceClient } from '../../packages/desktop-shell/src/main/features/session-service/infrastructure/SessionServiceClient';
import { findChromiumBinary } from '../../packages/desktop-shell/src/main/features/browser-preview/infrastructure/ChromiumLocator';
import { findPlaywrightFfmpeg } from '../../packages/desktop-shell/src/main/features/recordings/infrastructure/FfmpegGifAdapter';
import { browserPlacesFor } from '../../packages/desktop-shell/src/main/platform/browserPlaces';
import { locateGit } from '../../packages/desktop-shell/src/main/platform/gitBinary';
import { posixScript } from '../../packages/desktop-shell/src/main/features/task-tabs/infrastructure/posixSessionScript';
import { createClaudeHooks } from '../../packages/desktop-shell/src/main/platform/claudeHooks';
import { argumentLimit } from '../../packages/desktop-shell/src/main/platform/argumentLimit';
import { createFileWriters } from '../../packages/desktop-shell/src/main/platform/fileWriters';
import { createFolderMeasure } from '../../packages/desktop-shell/src/main/platform/folderMeasure';
import { createProcessMemory } from '../../packages/desktop-shell/src/main/platform/processMemory';
import { createProgramLookup } from '../../packages/desktop-shell/src/main/platform/programLookup';
import { createProcessTrees } from '../../packages/desktop-shell/src/main/platform/processTrees';
import { createRunningProcesses } from '../../packages/desktop-shell/src/main/platform/runningProcesses';
import { createSharedFiles } from '../../packages/desktop-shell/src/main/platform/sharedFiles';
import { findWindowsShells } from '../../packages/desktop-shell/src/main/platform/windowsShells';
import { createWorktreeRemover } from '../../packages/desktop-shell/src/main/platform/worktreeRemover';
import { type ClaudeHook } from '../../packages/desktop-shell/src/main/shared/claudeHooks';
import { type ProgramLookup } from '../../packages/desktop-shell/src/main/shared/programLookup';
import { createGitRunner } from '../../packages/desktop-shell/src/main/shared/gitRunner';

import { connectToService } from './sessionViewer';

export { fakeProgram } from './fakeProgram';
export { holdFile, runInside } from './heldFile';
export { connectToService, type SessionViewer } from './sessionViewer';

const ROOT = path.resolve(__dirname, '../..');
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

/** O bash com que o Claude Code roda comandos nesta máquina (no Windows, o do Git); null = o teste é pulado. */
export const findTestBash = async (): Promise<string | null> => (onWindows ? (await findWindowsShells(process.env, testProgramLookup({ PATH: process.env['PATH'] ?? '' }, os.homedir()))).bash : '/bin/bash');

export const GIT_BINARY = locateGit(process.platform, process.env);
export const testGit = createGitRunner(GIT_BINARY);
export const testSharedFiles = createSharedFiles(process.platform);
export const testWorktreeRemover = createWorktreeRemover(process.platform, testGit);

const browserPlaces = browserPlacesFor(process.platform, process.env, os.homedir());
export const testProcessTrees = createProcessTrees(process.platform, process.env);
export const testArgumentLimit = argumentLimit(process.platform);
export const testProgramLookup = (env: Record<string, string>, home: string): ProgramLookup => createProgramLookup(process.platform, env, home);
export const testClaudeHooks = createClaudeHooks(process.platform, process.env);
export const testFileWriters = createFileWriters(process.platform, process.env);
export const testFolderMeasure = createFolderMeasure(process.platform, process.env);
export const testProcessMemory = createProcessMemory(process.platform, process.env);
export const testRunningProcesses = createRunningProcesses(process.platform, process.env);
/** Programa de verdade desta máquina; null = o teste é pulado. No CI, faltar é falha: os testes sumiriam sem ninguém ver. */
async function requiredInCi(name: string, search: Promise<string | null>): Promise<string | null> {
  const binary = await search;
  if (!binary && process.env['CI']) {
    throw new Error(`o CI está sem ${name}: os testes reais dele não rodariam`);
  }
  return binary;
}
export const findTestChromium = (): Promise<string | null> => requiredInCi('navegador', findChromiumBinary(browserPlaces));
export const findTestFfmpeg = (): Promise<string | null> => requiredInCi('ffmpeg', findPlaywrightFfmpeg(browserPlaces));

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

export interface TestSessions extends SessionSystem {
  /** Pasta só deste teste; sai no `stop`. */
  readonly dir: string;
  /** Tela da sessão, com cores. */
  screen(name: string): Promise<string>;
  /** Digita uma linha e aperta Enter, como a pessoa. */
  type(name: string, line: string): Promise<void>;
  /** Como desligar o computador: as sessões e quem as guarda somem, os arquivos ficam. */
  powerOff(): Promise<void>;
  /** Encerra tudo e apaga a pasta. */
  stop(): Promise<void>;
}

/** Empacota um programa do Bento como o build faz; o nome muda com o conteúdo, e dois testes juntos não brigam. */
export async function bundleForTest(name: string, source: string | { readonly contents: string; readonly resolveDir: string }): Promise<string> {
  const { build } = await import('esbuild');
  const { outputFiles } = await build({
    ...(typeof source === 'string' ? { entryPoints: [source] } : { stdin: { ...source, loader: 'ts' as const } }),
    alias: { '@bento/core-domain': path.join(ROOT, 'packages/core-domain/src/index.ts') },
    bundle: true,
    platform: 'node',
    external: ['node-pty', 'electron'],
    // Processo do Node puro: módulo do app que cita o Electron carrega, mas não há Electron ali.
    banner: { js: "{const M=require('module'),load=M._load;M._load=(id,...rest)=>id==='electron'?{}:load(id,...rest)}" },
    write: false
  });
  const [{ contents, hash }] = outputFiles as [OutputFile];
  // Dentro do repositório: é dali que o `node-pty` é achado.
  const folder = path.join(ROOT, 'node_modules/.cache/bento-test');
  const file = path.join(folder, `${name}-${hash.replace(/\W/g, '')}.cjs`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(`${file}.${process.pid}`, contents);
    fs.renameSync(`${file}.${process.pid}`, file);
  }
  return file;
}

export const sessionServiceEntry = (): Promise<string> => bundleForTest('sessionService', path.join(ROOT, 'packages/desktop-shell/src/main/bootstrap/sessionService.ts'));

/** Sessões de terminal de verdade desta máquina (tmux ou serviço), num endereço só do teste (ou no de `sameAs`: outro Bento). */
export async function openTestSessions(sameAs?: TestSessions): Promise<TestSessions> {
  // A composição importa módulos do app; aqui não há Electron (nem o binário dele, em quem só roda os testes).
  vi.doMock('electron', () => ({}));
  const { createSessionSystem } = await import('../../packages/desktop-shell/src/main/bootstrap/sessionSystem');
  const dir = sameAs?.dir ?? fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento sessões-')));
  const socketPath = path.join(dir, 'sock', 'bento.sock');
  const system = createSessionSystem(process.platform, { env: process.env, socketPath, serviceEntry: onWindows ? await sessionServiceEntry() : '' });
  const powerOff = async (): Promise<void> => {
    if (onWindows) {
      await new SessionServiceClient({ address: sessionAddressOf(socketPath), startService: () => undefined }).stop();
    } else {
      await promisify(execFile)('/usr/bin/tmux', ['-S', socketPath, 'kill-server']).catch(() => undefined);
    }
  };
  return {
    ...system,
    dir,
    screen: async (name) => (await system.screens.read((names) => names.filter((item) => item === name))).get(name) ?? '',
    type: async (name, line) => {
      if (!onWindows) {
        const tmux = (...args: string[]): Promise<unknown> => promisify(execFile)('/usr/bin/tmux', ['-S', socketPath, 'send-keys', '-t', name, ...args]);
        await tmux('-l', line);
        await tmux('Enter');
        return;
      }
      const viewer = await connectToService(sessionAddressOf(socketPath));
      viewer.send({ op: 'attach', name, cols: 120, rows: 40 });
      viewer.send({ op: 'write', data: `${line}\r` });
      await vi.waitFor(() => expect(viewer.messages.length).toBeGreaterThan(0));
      viewer.socket.end();
    },
    powerOff,
    stop: async () => {
      await powerOff();
      await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    }
  };
}

export type PosixSession = Omit<EnsureTerminalSessionRequest, 'command'> & { readonly command?: string };

/** O pedido de sessão com o comando já no texto de `sh` que o tmux recebe. */
export function posixSession({ command, ...request }: EnsureTerminalSessionRequest): PosixSession {
  return command ? { ...request, command: posixScript(command) } : request;
}
