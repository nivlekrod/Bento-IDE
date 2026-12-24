import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { FLOW_RUNNER_SCRIPT } from './flowRunnerScript';
import { SESSION_SCRIPT } from './sessionScript';

const RUN_TIMEOUT_MS = 120_000;

const resultSchema = z.object({
  ok: z.boolean(),
  steps: z.number(),
  failedStep: z.number().optional(),
  tool: z.string().optional(),
  error: z.string().optional(),
  url: z.string().optional(),
  screenshot: z.string().nullable().optional(),
  ms: z.number().optional(),
  warning: z.string().optional()
});

export type FlowRunResult = z.infer<typeof resultSchema>;

export interface FlowRunnerDeps {
  /** Pasta do Bento onde o script do executor é gravado (0700). */
  readonly runtimeDirectory: string;
  /** `playwright-core` fora do `app.asar`. */
  readonly playwrightCorePath: string;
  /** `playwright/test` (o `expect` dos passos de asserção), fora do `app.asar`. */
  readonly playwrightTestPath: string;
  readonly node: { readonly command: string; readonly env: Readonly<Record<string, string>> };
}

export interface FlowRunInput {
  readonly endpoint: string;
  readonly flowFile: string;
  readonly screenshotFile: string;
  readonly stepTimeoutMs?: number;
  /** Valores dos passos: vão pela entrada padrão do processo, nunca pela linha de comando. */
  readonly vars?: { readonly params: Readonly<Record<string, string>>; readonly secrets: Readonly<Record<string, string>> };
}

export interface SessionRunInput {
  readonly endpoint: string;
  readonly action: 'save' | 'restore';
  /** Arquivo da sessão (cookies e localStorage): só o processo à parte lê e escreve. */
  readonly file: string;
  readonly url?: string | undefined;
  /** Código das asserções (`checkCode`). */
  readonly checks: ReadonlyArray<string>;
}

const sessionSchema = z.object({ ok: z.boolean(), error: z.string().optional(), cookies: z.number().optional(), origins: z.number().optional(), url: z.string().optional() });

export type SessionRunResult = z.infer<typeof sessionSchema>;

const SCRIPTS = { flow: { file: 'flow-runner.cjs', source: FLOW_RUNNER_SCRIPT }, session: { file: 'session-runner.cjs', source: SESSION_SCRIPT } } as const;

/** Repete um fluxo salvo e salva/restaura a sessão no navegador da aba, sem IA: só o resultado volta. */
export class FlowRunner {
  private readonly scripts = new Map<keyof typeof SCRIPTS, Promise<string>>();

  public constructor(private readonly deps: FlowRunnerDeps) {}

  public async run(input: FlowRunInput): Promise<FlowRunResult> {
    const args = [input.endpoint, input.flowFile, input.screenshotFile, String(input.stepTimeoutMs ?? 15_000)];
    const line = await this.exec('flow', args, JSON.stringify(input.vars ?? {}));
    try {
      return resultSchema.parse(JSON.parse(line));
    } catch {
      return { ok: false, steps: 0, error: 'O fluxo não terminou (tempo esgotado ou navegador fechado).' };
    }
  }

  public async session(input: SessionRunInput): Promise<SessionRunResult> {
    const { endpoint, ...request } = input;
    const line = await this.exec('session', [endpoint], JSON.stringify(request));
    try {
      return sessionSchema.parse(JSON.parse(line));
    } catch {
      return { ok: false, error: 'A sessão não terminou (tempo esgotado ou navegador fechado).' };
    }
  }

  /** Roda o script com o Node do Bento e devolve a última linha da saída. */
  private async exec(kind: keyof typeof SCRIPTS, args: ReadonlyArray<string>, stdin: string): Promise<string> {
    const script = await this.ensureScript(kind);
    const all = [script, this.deps.playwrightCorePath, this.deps.playwrightTestPath, ...args];
    const stdout = await new Promise<string>((resolve) => {
      const child = execFile(this.deps.node.command, all, { env: { ...process.env, ...this.deps.node.env }, timeout: RUN_TIMEOUT_MS, windowsHide: true }, (_error, out) => resolve(String(out)));
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(stdin);
    });
    return stdout.trim().split('\n').pop() ?? '';
  }

  private ensureScript(kind: keyof typeof SCRIPTS): Promise<string> {
    const existing = this.scripts.get(kind);
    if (existing) {
      return existing;
    }
    const created = (async () => {
      await fs.mkdir(this.deps.runtimeDirectory, { recursive: true, mode: 0o700 });
      const file = path.join(this.deps.runtimeDirectory, SCRIPTS[kind].file);
      await fs.writeFile(file, SCRIPTS[kind].source, { mode: 0o600 });
      return file;
    })();
    this.scripts.set(kind, created);
    return created;
  }
}
