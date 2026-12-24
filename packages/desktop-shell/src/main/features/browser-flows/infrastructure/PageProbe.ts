import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { PAGE_PROBE_SCRIPT } from './pageProbeScript';

const PROBE_TIMEOUT_MS = 30_000;

const clickSchema = z.object({
  clicked: z.boolean(),
  method: z.enum(['normal', 'after-wait', 'after-scroll', 'forced', 'dom']).optional(),
  reason: z.string().optional(),
  covering: z.string().optional(),
  animating: z.string().optional(),
  matches: z.number().optional(),
  url: z.string().optional()
});

const viewportSchema = z.object({ width: z.number(), height: z.number(), dpr: z.number(), pages: z.number(), url: z.string() });

const scrollSchema = z.object({
  scrollY: z.number(),
  scrollHeight: z.number(),
  viewportHeight: z.number(),
  atBottom: z.boolean(),
  container: z.string(),
  found: z.boolean().optional(),
  url: z.string()
});

export type PageClickResult = z.infer<typeof clickSchema>;
export type PageScrollResult = z.infer<typeof scrollSchema>;

/** Para onde rolar: topo, fim, alguns pixels (negativo sobe) ou até um texto. */
export type PageScrollInput = { readonly to: 'top' | 'bottom' } | { readonly pixels: number } | { readonly text: string };

export type PageViewport = z.infer<typeof viewportSchema>;

/** Alvo e modo do clique (o mesmo formato do `click_smart`). */
export interface PageClickInput {
  readonly target: { readonly role: string; readonly name?: string } | { readonly text: string } | { readonly selector: string };
  readonly mode: 'auto' | 'dom' | 'real';
  readonly exact?: boolean;
  readonly nth?: number;
}

export interface PageProbeDeps {
  /** Pasta do Bento onde o script é gravado (0700). */
  readonly runtimeDirectory: string;
  /** `playwright-core` fora do `app.asar`. */
  readonly playwrightCorePath: string;
  readonly node: { readonly command: string; readonly env: Readonly<Record<string, string>> };
}

/** Clique com diagnóstico e leitura da janela na aba ativa do navegador, num processo à parte. */
export class PageProbe {
  private script: Promise<string> | null = null;

  public constructor(private readonly deps: PageProbeDeps) {}

  public async click(endpoint: string, input: PageClickInput): Promise<PageClickResult> {
    const line = await this.exec(endpoint, { action: 'click', ...input });
    const parsed = clickSchema.safeParse(line);
    return parsed.success ? parsed.data : { clicked: false, reason: 'O clique não terminou (tempo esgotado ou navegador fechado).' };
  }

  public async viewport(endpoint: string): Promise<PageViewport> {
    const line = await this.exec(endpoint, { action: 'viewport' });
    const parsed = viewportSchema.safeParse(line);
    if (!parsed.success) {
      const reason = (line as { reason?: unknown } | null)?.reason;
      throw new Error(`Não deu para ler a janela da aba${typeof reason === 'string' ? `: ${reason}` : '.'}`);
    }
    return parsed.data;
  }

  public async scroll(endpoint: string, input: PageScrollInput): Promise<PageScrollResult> {
    const line = await this.exec(endpoint, { action: 'scroll', ...input });
    const parsed = scrollSchema.safeParse(line);
    if (!parsed.success) {
      const reason = (line as { reason?: unknown } | null)?.reason;
      throw new Error(`Não deu para rolar a página${typeof reason === 'string' ? `: ${reason}` : '.'}`);
    }
    return parsed.data;
  }

  /** Roda o script e devolve a última linha de saída já como JSON (null se não veio). */
  private async exec(endpoint: string, request: Record<string, unknown>): Promise<unknown> {
    const script = await this.ensureScript();
    const options = { env: { ...process.env, ...this.deps.node.env }, timeout: PROBE_TIMEOUT_MS, windowsHide: true };
    const stdout = await new Promise<string>((resolve) => {
      execFile(this.deps.node.command, [script, this.deps.playwrightCorePath, endpoint, JSON.stringify(request)], options, (_error, out) => resolve(String(out)));
    });
    try {
      return JSON.parse(stdout.trim().split('\n').pop() ?? '') as unknown;
    } catch {
      return null;
    }
  }

  private ensureScript(): Promise<string> {
    this.script ??= fs
      .mkdir(this.deps.runtimeDirectory, { recursive: true, mode: 0o700 })
      .then(async () => {
        const file = path.join(this.deps.runtimeDirectory, 'page-probe.cjs');
        await fs.writeFile(file, PAGE_PROBE_SCRIPT, { mode: 0o600 });
        return file;
      });
    return this.script;
  }
}
