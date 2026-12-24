import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { windowsPending } from '@bento/test-support';
import { reapOrphanTheiaBackends } from './orphanTheiaBackends';
import { TheiaBackendProcessManager } from './TheiaBackendProcessManager';

/**
 * Backend falso: responde HTTP na `--port` (ou fica mudo) e deixa um neto no mesmo grupo, como o
 * ipc-bootstrap do Theia. Só processos criados aqui são encerrados.
 */
const FAKE_BACKEND = `
const http = require('node:http');
const { spawn } = require('node:child_process');
spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', __dirname], { stdio: 'ignore' });
const port = Number(process.argv.find((arg) => arg.startsWith('--port=')).slice(7));
if (!require('node:fs').existsSync(__dirname + '/mute')) {
  http.createServer((req, res) => res.end('ok')).listen(port, '127.0.0.1');
} else {
  setInterval(() => {}, 1000);
}
`;

const dirs: string[] = [];
const managers: TheiaBackendProcessManager[] = [];

function theiaApp(options: { readonly mute?: boolean } = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-theia-it-'));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, 'lib', 'backend'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'lib', 'backend', 'main.js'), FAKE_BACKEND);
  if (options.mute) {
    fs.writeFileSync(path.join(dir, 'lib', 'backend', 'mute'), '');
  }
  return dir;
}

function manager(dir: string, readyTimeoutMs?: number): TheiaBackendProcessManager {
  const files = { tabsFilePath: '', tmuxSocketPath: '', claudeAccountsPath: '', portFile: path.join(dir, 'theia-port.json') };
  const created = new TheiaBackendProcessManager(dir, files, readyTimeoutMs);
  managers.push(created);
  return created;
}

/** Pids vivos (fora zumbis) cujo comando cita a pasta do teste. */
function processesOf(dir: string): number[] {
  const output = execFileSync('ps', ['-eo', 'pid=,stat=,args='], { encoding: 'utf-8' });
  return output
    .split('\n')
    .filter((line) => line.includes(dir) && !/^\s*\d+\s+Z/.test(line))
    .map((line) => Number(line.trim().split(/\s+/)[0]));
}

async function until(check: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}

function killTestGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // Já saiu.
  }
}

afterEach(async () => {
  managers.splice(0).forEach((created) => created.stop());
  for (const dir of dirs.splice(0)) {
    processesOf(dir).forEach(killTestGroup);
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

windowsPending('M3', 'encerrar o Theia e os filhos sem ps nem grupo').describe('TheiaBackendProcessManager com um backend falso (R78)', () => {
  it('stop() encerra o backend com o grupo (neto incluído) e nada sobe depois', async () => {
    const dir = theiaApp();
    const backend = manager(dir);
    const url = await backend.ensureStarted();
    expect(await (await fetch(url)).text()).toBe('ok');
    expect(await until(() => processesOf(dir).length >= 2)).toBe(true);
    backend.stop();
    expect(await until(() => processesOf(dir).length === 0)).toBe(true);
    await expect(backend.ensureStarted()).rejects.toThrow(/fechando/);
    expect(processesOf(dir)).toEqual([]);
  });

  it('stop() no meio da subida não deixa backend para trás', async () => {
    const dir = theiaApp();
    const backend = manager(dir);
    const starting = backend.ensureStarted();
    backend.stop();
    await expect(starting).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(processesOf(dir)).toEqual([]);
  });

  it('backend que não responde a tempo sai com o grupo; a nova tentativa não deixa o anterior órfão', async () => {
    const dir = theiaApp({ mute: true });
    const backend = manager(dir, 800);
    await expect(backend.ensureStarted()).rejects.toThrow(/Timeout/);
    expect(await until(() => processesOf(dir).length === 0)).toBe(true);
    await expect(backend.ensureStarted()).rejects.toThrow(/Timeout/);
    expect(await until(() => processesOf(dir).length === 0)).toBe(true);
  });

  it('backend que morreu sozinho é trocado por um novo na próxima aba, sem URL morta', async () => {
    const dir = theiaApp();
    const backend = manager(dir);
    await backend.ensureStarted();
    const first = backend.pid as number;
    killTestGroup(first);
    expect(await until(() => backend.pid === null)).toBe(true);
    const url = await backend.ensureStarted();
    expect(backend.pid).not.toBe(first);
    expect(await (await fetch(url)).text()).toBe('ok');
  });
});

windowsPending('M3', 'encerrar o Theia e os filhos sem ps nem grupo').describe('reapOrphanTheiaBackends com processo real (R78)', () => {
  it('acha o backend órfão criado aqui; só o grupo do teste é encerrado', async () => {
    const dir = theiaApp();
    const entry = path.join(dir, 'lib', 'backend', 'main.js');
    // setsid: o falso vira líder do próprio grupo, como o spawn `detached`; o sh sai e ele fica órfão.
    const sh = spawn('sh', ['-c', 'setsid "$@" >/dev/null 2>&1 </dev/null &', 'sh', process.execPath, entry, '--hostname=127.0.0.1', '--port=0'], { stdio: 'ignore' });
    await new Promise((resolve) => sh.once('exit', resolve));
    expect(await until(() => processesOf(dir).length >= 1)).toBe(true);
    const fake = Math.min(...processesOf(dir));
    const found: number[] = [];
    await reapOrphanTheiaBackends({ ownTheiaDir: dir, keepPids: [], killGroup: (pgid) => found.push(pgid) });
    const ppid = Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(fake)], { encoding: 'utf-8' }).trim());
    const parent = ppid === 1 ? 'init' : execFileSync('ps', ['-o', 'args=', '-p', String(ppid)], { encoding: 'utf-8' });
    // Adotado por outro subreaper (ex.: o do CI) não é órfão para o Bento: aí não pode entrar.
    expect(found.includes(fake)).toBe(ppid === 1 || /systemd --user/.test(parent));
    killTestGroup(fake);
    expect(await until(() => processesOf(dir).length === 0)).toBe(true);
  });
});
