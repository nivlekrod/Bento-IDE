import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { isWindowsPath } from '@bento/core-domain';
import { resolveNodeRuntime } from '../../../shared/nodeRuntime';
import { type ProcessTrees } from '../../../shared/processTrees';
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

/** O que o backend do Theia lê (abas, contas, onde estão as sessões) e onde a porta preferida fica gravada. */
export interface TheiaBackendFiles {
  readonly tabsFilePath: string;
  readonly sessionEnvironment: () => Promise<Readonly<Record<string, string>>>;
  readonly claudeAccountsPath: string;
  readonly portFile: string;
}

export class TheiaBackendProcessManager {
  private childProcess: ChildProcess | null = null;
  private baseUrl: string | null = null;
  private startupPromise: Promise<string> | null = null;
  private lastPort: TheiaPortChoice | null = null;
  /** Depois do `stop()` (o Bento fechando ou reiniciando) nada sobe de novo: seria um backend sem dono. */
  private stopped = false;

  public constructor(
    private readonly theiaAppDir: string,
    private readonly files: TheiaBackendFiles,
    private readonly processes: ProcessTrees,
    private readonly readyTimeoutMs = 25_000
  ) {}

  /** Porta da última subida e se era a preferida (para o log de tempos). */
  public get portChoice(): TheiaPortChoice | null {
    return this.lastPort;
  }

  /** Backend vivo deste Bento (o reaper de órfãos nunca toca nele). */
  public get pid(): number | null {
    return this.childProcess?.pid ?? null;
  }

  public async ensureStarted(): Promise<string> {
    const overrideUrl = process.env['BENTO_IDE_URL']?.trim();
    if (overrideUrl && overrideUrl.length > 0) {
      return overrideUrl;
    }
    if (this.stopped) {
      throw new Error('O Bento está fechando: o Theia não sobe de novo.');
    }
    if (this.baseUrl && this.childProcess) {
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

  /** Encerra o backend com os filhos e não deixa subir outro (nem o que estava a caminho). */
  public stop(): void {
    this.stopped = true;
    if (this.childProcess) {
      this.killBackendTree(this.childProcess);
    }
    this.childProcess = null;
    this.baseUrl = null;
  }

  /** Encerra na hora com tudo o que o backend abriu (ipc-bootstrap e plugin-hosts vão junto). */
  private killBackendTree(child: ChildProcess): void {
    if (child.pid) {
      this.processes.kill(child.pid);
    }
  }

  private async startInternal(): Promise<string> {
    const backendEntry = findBackendEntry(this.theiaAppDir);
    const sessionEnvironment = await this.files.sessionEnvironment();
    this.lastPort = await pickTheiaPort(this.files.portFile);
    // `stop()` até aqui: subir agora deixaria um backend órfão.
    if (this.stopped) {
      throw new Error('O Bento está fechando: o Theia não sobe de novo.');
    }
    const { port } = this.lastPort;
    const url = `http://127.0.0.1:${port}`;
    const child = this.spawnBackend(backendEntry, port, sessionEnvironment);
    let exited = false;
    const onGone = (): void => {
      exited = true;
      // Backend que morreu sozinho (ou nem subiu): a próxima aba sobe outro em vez de usar a URL morta.
      if (this.childProcess === child) {
        this.childProcess = null;
        this.baseUrl = null;
      }
    };
    child.once('exit', onGone);
    child.once('error', onGone);

    try {
      await waitForServer(url, this.readyTimeoutMs, () => exited);
    } catch (error) {
      // Nunca deixar para trás um backend que não respondeu: a próxima tentativa perderia a referência dele.
      if (!exited) {
        this.killBackendTree(child);
      }
      if (this.childProcess === child) {
        this.childProcess = null;
      }
      throw error;
    }
    this.baseUrl = url;
    return url;
  }

  private spawnBackend(backendEntry: string, port: number, sessionEnvironment: Readonly<Record<string, string>>): ChildProcess {
    const node = resolveNodeRuntime();
    // Um filho por vez: o anterior (se houver) sai antes de perder a referência.
    if (this.childProcess) {
      this.killBackendTree(this.childProcess);
    }
    const child = spawn(node.command, theiaBackendArgs(backendEntry, port, this.theiaAppDir), {
      cwd: this.theiaAppDir,
      ...this.processes.spawnOptions,
      env: {
        ...process.env,
        ...node.env,
        BENTO_TABS_PATH: this.files.tabsFilePath,
        ...sessionEnvironment,
        BENTO_CLAUDE_ACCOUNTS_PATH: this.files.claudeAccountsPath
      },
      stdio: 'ignore'
    });
    child.unref();
    this.childProcess = child;
    return child;
  }
}
