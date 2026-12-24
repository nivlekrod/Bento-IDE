import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { isWindowsPath } from '@bento/core-domain';
import { resolveNodeRuntime } from '../../../shared/nodeRuntime';
import { pickTheiaPort, type TheiaPortChoice } from './theiaPort';

function checkServerReady(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve((res.statusCode ?? 500) < 500);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForServer(url: string, timeoutMs: number, exited: () => boolean): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // O backend saiu (ex.: outro processo pegou a porta no meio tempo): falha já, a próxima tentativa sorteia outra.
    if (exited()) {
      throw new Error(`Backend do Eclipse Theia saiu antes de responder em ${url}.`);
    }
    if (await checkServerReady(url)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timeout aguardando backend do Eclipse Theia em ${url}.`);
}

/**
 * Em dev o Theia roda de `src-gen` (usa o node_modules do repositório); no executável só existe o
 * `lib/` empacotado pelo `theia build`, que roda sozinho.
 */
export function findBackendEntry(theiaAppDir: string): string {
  const candidates = [
    path.join(theiaAppDir, 'src-gen', 'backend', 'main.js'),
    path.join(theiaAppDir, 'lib', 'backend', 'main.js')
  ];
  const entry = candidates.find((candidate) => fs.existsSync(candidate));
  if (!entry) {
    throw new Error(`Backend do Eclipse Theia não encontrado em "${theiaAppDir}". Execute yarn build:ide.`);
  }
  return entry;
}

/**
 * Argumentos do backend do Theia. As extensões VS Code embutidas (Vue, TypeScript, Prettier,
 * gramáticas) ficam em `<app do Theia>/plugins`, ao lado do `lib/`, em dev e no executável.
 */
export function theiaBackendArgs(backendEntry: string, port: number, theiaAppDir: string): string[] {
  return [
    backendEntry,
    '--hostname=127.0.0.1',
    `--port=${port}`,
    `--plugins=local-dir:${path.join(theiaAppDir, 'plugins')}`
  ];
}

/** O Theia lê a pasta do `#` como caminho de URI: `/C:/x`, `//servidor/x` ou, no POSIX, o próprio caminho. */
export function tabUrl(baseUrl: string, workspaceDirectory: string): string {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const folder = isWindowsPath(workspaceDirectory) ? workspaceDirectory.replaceAll('\\', '/').replace(/^(?=[a-zA-Z]:)/, '/') : workspaceDirectory;
  return `${normalizedBase}/#${encodeURI(folder)}`;
}

/** Arquivos que o backend do Theia lê (abas, socket do tmux, contas) e onde a porta preferida fica gravada. */
export interface TheiaBackendFiles {
  readonly tabsFilePath: string;
  readonly tmuxSocketPath: string;
  readonly claudeAccountsPath: string;
  readonly portFile: string;
}

export class TheiaBackendProcessManager {
  private childProcess: ChildProcess | null = null;
  private baseUrl: string | null = null;
  private startupPromise: Promise<string> | null = null;
  private lastPort: TheiaPortChoice | null = null;

  public constructor(
    private readonly theiaAppDir: string,
    private readonly files: TheiaBackendFiles
  ) {}

  /** Porta da última subida e se era a preferida (para o log de tempos). */
  public get portChoice(): TheiaPortChoice | null {
    return this.lastPort;
  }

  public async ensureStarted(): Promise<string> {
    const overrideUrl = process.env['BENTO_IDE_URL']?.trim();
    if (overrideUrl && overrideUrl.length > 0) {
      return overrideUrl;
    }

    if (this.baseUrl && this.childProcess && !this.childProcess.killed) {
      return this.baseUrl;
    }

    if (!this.startupPromise) {
      this.startupPromise = this.startInternal().finally(() => {
        this.startupPromise = null;
      });
    }

    return this.startupPromise;
  }

  public buildTabUrl(baseUrl: string, workspaceDirectory: string): string {
    return tabUrl(baseUrl, workspaceDirectory);
  }

  public stop(): void {
    const pid = this.childProcess?.pid;
    if (pid) {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        this.childProcess?.kill('SIGKILL');
      }
    }
    this.childProcess = null;
    this.baseUrl = null;
  }

  private async startInternal(): Promise<string> {
    const backendEntry = findBackendEntry(this.theiaAppDir);
    this.lastPort = await pickTheiaPort(this.files.portFile);
    const { port } = this.lastPort;
    const url = `http://127.0.0.1:${port}`;
    const node = resolveNodeRuntime();

    this.childProcess = spawn(
      node.command,
      theiaBackendArgs(backendEntry, port, this.theiaAppDir),
      {
        cwd: this.theiaAppDir,
        detached: true,
        env: {
          ...process.env,
          ...node.env,
          BENTO_TABS_PATH: this.files.tabsFilePath,
          BENTO_TMUX_SOCKET: this.files.tmuxSocketPath,
          BENTO_CLAUDE_ACCOUNTS_PATH: this.files.claudeAccountsPath
        },
        stdio: 'ignore'
      }
    );
    const child = this.childProcess;
    let exited = false;
    child.once('exit', () => {
      exited = true;
    });
    child.unref();

    await waitForServer(url, 25_000, () => exited);
    this.baseUrl = url;
    return url;
  }
}
