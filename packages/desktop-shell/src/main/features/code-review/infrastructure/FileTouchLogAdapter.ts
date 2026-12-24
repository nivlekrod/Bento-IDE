import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { type FileTouch, type FileTouchLog } from '@bento/core-domain';
import { type ClaudeHooks } from '../../../shared/claudeHooks';

/** Ferramentas do Claude que gravam arquivo (hook oficial `PostToolUse`). */
export const TOUCH_TOOLS = 'Write|Edit|MultiEdit|NotebookEdit';

/** Lê o registro: primeira vez e quantas vezes cada arquivo (relativo à pasta da aba) foi tocado. */
export function parseTouchLog(content: string, toRelative: (absolutePath: string) => string | null): Map<string, FileTouch> {
  const touches = new Map<string, FileTouch>();
  for (const line of content.split('\n')) {
    const [rawTime, absolutePath] = line.split('\t');
    const time = Number(rawTime);
    const relative = absolutePath ? toRelative(absolutePath) : null;
    if (!relative || !Number.isFinite(time)) {
      continue;
    }
    const previous = touches.get(relative);
    touches.set(relative, {
      firstTouchedAtMs: previous ? Math.min(previous.firstTouchedAtMs, time) : time,
      count: (previous?.count ?? 0) + 1
    });
  }
  return touches;
}

/** Caminho relativo à pasta da aba; fora dela (ou a própria pasta), null. */
export function relativeInside(roots: ReadonlyArray<string>, absolutePath: string): string | null {
  for (const root of roots) {
    const relative = path.relative(root, absolutePath);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
      return relative.split(path.sep).join('/');
    }
  }
  return null;
}

/** Nome dos registros de uma aba (hash da pasta: o caminho não aparece no nome do arquivo). */
export function tabLogKey(workspaceDirectory: string): string {
  return createHash('sha256').update(path.resolve(workspaceDirectory)).digest('hex').slice(0, 32);
}

/** Registro de arquivos tocados pelo Claude, um arquivo por pasta de aba, dentro da config do Bento. */
export class FileTouchLogAdapter implements FileTouchLog {
  public constructor(
    private readonly baseDir: string,
    private readonly hooks: ClaudeHooks
  ) {}

  public logPath(workspaceDirectory: string): string {
    return path.join(this.baseDir, `${tabLogKey(workspaceDirectory)}.log`);
  }

  /** Configuração do hook para o `--settings` do Claude da aba (cria a pasta 0700); `extra` entra junto. */
  public async hookSettings(
    workspaceDirectory: string,
    extra: ReadonlyArray<Record<string, unknown>> = []
  ): Promise<Record<string, unknown>> {
    await fs.mkdir(this.baseDir, { recursive: true, mode: 0o700 });
    return { PostToolUse: [{ matcher: TOUCH_TOOLS, hooks: [this.hooks.recordTouch(this.logPath(workspaceDirectory))] }, ...extra] };
  }

  public async read(workspaceDirectory: string): Promise<ReadonlyMap<string, FileTouch>> {
    const content = await fs.readFile(this.logPath(workspaceDirectory), 'utf-8').catch(() => '');
    if (!content) {
      return new Map();
    }
    const real = await fs.realpath(workspaceDirectory).catch(() => workspaceDirectory);
    const roots = [path.resolve(workspaceDirectory), real];
    return parseTouchLog(content, (absolutePath) => relativeInside(roots, absolutePath));
  }

  public async clear(workspaceDirectory: string): Promise<void> {
    await fs.rm(this.logPath(workspaceDirectory), { force: true });
  }
}
