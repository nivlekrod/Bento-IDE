import { type ChildProcess, spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { removeTree } from '../../../shared/heldFiles';
import { type ProcessTrees } from '../../../shared/processTrees';
import { removeFolderNow } from '../../../shared/removeFolderNow';

export interface BrowserEndpoint {
  /** Para o `--cdp-endpoint` do MCP. */
  readonly httpUrl: string;
  /** Para a conexão CDP do screencast. */
  readonly wsUrl: string;
}

export interface HeadlessBrowserOptions {
  readonly binary: string;
  /** 0 = o Chromium escolhe uma porta livre (lida do `DevToolsActivePort` do perfil). */
  readonly port: number;
  readonly profileDir: string;
  readonly processes: ProcessTrees;
}

// Sem janela no sistema: nada recebe foco. O desenho da página continua igual ao de um Chromium com janela.
const BASE_ARGS = [
  '--headless=new',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-background-networking',
  '--window-size=1280,800',
  '--remote-debugging-address=127.0.0.1'
];
/** A primeira abertura depois de ligar o computador passa de 10 s em máquina lenta; se ele fecha antes, sai na hora. */
const START_TIMEOUT_MS = 25_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Quem ocupa a porta pode aceitar a ligação e nunca responder. */
const ENDPOINT_TIMEOUT_MS = 1000;

async function readEndpoint(port: number): Promise<BrowserEndpoint | null> {
  const httpUrl = `http://127.0.0.1:${port}`;
  try {
    const response = await fetch(`${httpUrl}/json/version`, { signal: AbortSignal.timeout(ENDPOINT_TIMEOUT_MS) });
    if (!response.ok) {
      return null;
    }
    const body = (await response.json()) as { webSocketDebuggerUrl?: string };
    return body.webSocketDebuggerUrl ? { httpUrl, wsUrl: body.webSocketDebuggerUrl } : null;
  } catch {
    return null;
  }
}

/** Porta que o Chromium escolheu com `--remote-debugging-port=0` (1ª linha do arquivo). */
async function readActivePort(profileDir: string): Promise<number | null> {
  try {
    const port = Number((await fs.readFile(path.join(profileDir, 'DevToolsActivePort'), 'utf-8')).split('\n')[0]);
    return port > 0 ? port : null;
  } catch {
    return null;
  }
}

/**
 * No Windows o arquivo segue preso por um instante depois de o processo sair (medido: até ~100 ms). Se nem
 * esperando sair, a próxima abertura do Bento apaga: o fechamento do app nunca falha por isso.
 */
function removeProfileNow(profileDir: string): void {
  const deadline = Date.now() + 500;
  do {
    try {
      removeFolderNow(profileDir);
      return;
    } catch {
      // arquivo ainda preso
    }
  } while (Date.now() < deadline);
}

/** Um Chromium headless com perfil próprio (0700), apagado ao parar. */
export class HeadlessBrowserProcess {
  private child: ChildProcess | null = null;
  /** Falha ao abrir o executável (ex.: o Playwright de outro projeto apagou essa versão do Chromium). */
  private spawnError: string | null = null;

  public constructor(private readonly options: HeadlessBrowserOptions) {}

  public isRunning(): boolean {
    return this.child !== null;
  }

  public async start(onExit: () => void): Promise<BrowserEndpoint> {
    if (this.options.port !== 0 && (await readEndpoint(this.options.port))) {
      throw new Error(`A porta ${this.options.port} já está em uso por outro processo.`);
    }
    await removeTree(this.options.profileDir);
    await fs.mkdir(this.options.profileDir, { recursive: true, mode: 0o700 });
    const child = spawn(
      this.options.binary,
      [...BASE_ARGS, `--remote-debugging-port=${this.options.port}`, `--user-data-dir=${this.options.profileDir}`, 'about:blank'],
      // Parar encerra a árvore toda (a T0 mostrou que matar só o principal deixa os renderers órfãos).
      { ...this.options.processes.spawnOptions, stdio: 'ignore' }
    );
    this.child = child;
    this.spawnError = null;
    // Sem este ouvinte, o ENOENT do spawn vira exceção não tratada no processo principal.
    child.once('error', (error) => {
      if (this.child === child) {
        this.spawnError = error.message;
        this.child = null;
        onExit();
      }
    });
    child.once('exit', () => {
      if (this.child === child) {
        this.child = null;
        onExit();
      }
    });
    return this.waitReady();
  }

  public async stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (child?.pid && child.exitCode === null) {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      this.options.processes.terminate(child.pid);
      await Promise.race([exited, sleep(3000)]);
      if (child.exitCode === null) {
        this.options.processes.kill(child.pid);
      }
    }
    // Arquivo ainda preso não deixa o navegador "ligado": a próxima abertura apaga o perfil.
    await removeTree(this.options.profileDir).catch(() => undefined);
  }

  /** Encerramento síncrono para o fechamento do app (no Linux o Chromium não morre junto com o Electron). */
  public killNow(): void {
    const child = this.child;
    this.child = null;
    if (child?.pid && child.exitCode === null) {
      this.options.processes.kill(child.pid);
    }
    removeProfileNow(this.options.profileDir);
  }

  private async waitReady(): Promise<BrowserEndpoint> {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (!this.child) {
        throw new Error(this.spawnError ? `Não deu para abrir o Chromium (${this.spawnError}). Tente de novo.` : 'O navegador fechou ao iniciar.');
      }
      const port = this.options.port || (await readActivePort(this.options.profileDir));
      const endpoint = port ? await readEndpoint(port) : null;
      if (endpoint) {
        return endpoint;
      }
      await sleep(150);
    }
    await this.stop();
    throw new Error('O navegador não respondeu a tempo.');
  }
}
