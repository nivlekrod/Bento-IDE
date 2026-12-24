import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { type FileWriters } from '../../../shared/fileWriters';

/**
 * Onde o Claude Code grava, ao vivo, a saída de cada comando: `<tmp>/claude-<uid>/<projeto>/<sessão>/tasks/<id>.output`
 * (`<tmp>\claude\...` no Windows).
 * Só leitura: o Bento nunca escreve, move nem apaga nada ali.
 */
export class ClaudeTaskOutputs {
  private readonly dirs = new Map<string, string>();

  public constructor(
    private readonly fileWriters: FileWriters,
    private readonly tmpRoots: () => ReadonlyArray<string> = defaultTmpRoots
  ) {}

  /** Pasta `tasks` da sessão do Claude; null enquanto ela não existe. */
  public async tasksDir(sessionId: string): Promise<string | null> {
    const cached = this.dirs.get(sessionId);
    if (cached) {
      return cached;
    }
    for (const root of new Set(this.tmpRoots())) {
      const projects = await fs.readdir(root).catch(() => []);
      for (const project of projects) {
        const candidate = path.join(root, project, sessionId, 'tasks');
        if ((await fs.stat(candidate).catch(() => null))?.isDirectory()) {
          this.dirs.set(sessionId, candidate);
          return candidate;
        }
      }
    }
    return null;
  }

  /** Arquivos de saída (comuns, não links) criados a partir de `sinceMs`, fora dos já usados. */
  public async newOutputs(dir: string, sinceMs: number, taken: ReadonlySet<string>): Promise<string[]> {
    const names = (await fs.readdir(dir).catch(() => [])).filter((name) => name.endsWith('.output'));
    const found: Array<{ file: string; born: number }> = [];
    for (const name of names) {
      const file = path.join(dir, name);
      const info = taken.has(file) ? null : await fs.lstat(file).catch(() => null);
      const born = info ? info.birthtimeMs || info.mtimeMs : 0;
      if (info?.isFile() && born >= sinceMs) {
        found.push({ file, born });
      }
    }
    return found.sort((a, b) => a.born - b.born).map((entry) => entry.file);
  }

  /** Linha de comando do shell que escreve em cada arquivo; sem dono conhecido, o arquivo fica de fora. */
  public writers(files: ReadonlyArray<string>): Promise<ReadonlyMap<string, string>> {
    return this.fileWriters.shellsOf(files);
  }
}

/** No Windows o Claude não separa por usuário: a pasta temporária já é de cada um. */
function defaultTmpRoots(): ReadonlyArray<string> {
  const uid = process.getuid?.();
  const bases = [process.env['CLAUDE_CODE_TMPDIR'], os.tmpdir(), uid === undefined ? '' : '/tmp'].filter((base): base is string => Boolean(base?.trim()));
  return bases.map((base) => path.join(base, uid === undefined ? 'claude' : `claude-${uid}`));
}

/** Compara comando e linha de comando sem aspas, barras e espaços (o Claude cita o comando no `eval`). */
export function commandLineRuns(commandLine: string, command: string): boolean {
  const squash = (text: string) => text.replace(/['"\\\s]/g, '');
  const wanted = squash(command);
  return wanted.length > 0 && squash(commandLine).includes(wanted);
}

/** A ferramenta PowerShell do Claude leva o comando por esta variável: a linha não diz qual é. */
const COMMAND_IN_VARIABLE = 'CLAUDE_CODE_SHELL_LAUNCHER_SCRIPT';

/**
 * Quais dos comandos à espera podem ser os donos da saída que `commandLine` escreve; mais de um = ainda
 * não dá para saber. shortcut: PowerShell sem o nome na linha vale quando só há um à espera; trocar se o
 * Claude passar a dizer o arquivo no hook.
 */
export function ownersOf<T extends { readonly event: { readonly command: string; readonly shell: string } }>(commandLine: string, waiting: ReadonlyArray<T>): T[] {
  if (commandLine.includes(COMMAND_IN_VARIABLE)) {
    return waiting.filter(({ event }) => event.shell === 'PowerShell');
  }
  return waiting.filter(({ event }) => commandLineRuns(commandLine, event.command)).slice(0, 1);
}
