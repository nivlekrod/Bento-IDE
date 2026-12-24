import { isAbsolutePath } from '@bento/core-domain';

/** Começo de um comando digitado no terminal comum da aba (hook do fish ou do bash, R71). */
export interface ShellCommandStart {
  readonly kind: 'start';
  readonly id: string;
  /** ms desde a época; null quando o shell não sabe (fish): vale a hora da leitura. */
  readonly startedAt: number | null;
  readonly cwd: string;
  readonly command: string;
}

export interface ShellCommandEnd {
  readonly kind: 'end';
  readonly id: string;
  readonly exitCode: number;
  readonly durationMs: number | null;
}

export type ShellSpoolRecord = ShellCommandStart | ShellCommandEnd;

const FIELDS = 5;
const ENTRY_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX_COMMAND = 200_000;
const MAX_CWD = 4096;

function optionalNumber(text: string): number | null {
  return /^\d{1,16}$/.test(text) ? Number(text) : null;
}

function toStart(id: string, startedAt: string, cwd: string, rawCommand: string): ShellCommandStart | null {
  const command = rawCommand.trim();
  const validCommand = command.length > 0 && command.length <= MAX_COMMAND;
  const validCwd = isAbsolutePath(cwd) && cwd.length <= MAX_CWD;
  return validCommand && validCwd ? { kind: 'start', id, startedAt: optionalNumber(startedAt), cwd, command } : null;
}

function toEnd(id: string, code: string, duration: string): ShellCommandEnd | null {
  const exitCode = optionalNumber(code);
  return exitCode === null ? null : { kind: 'end', id, exitCode, durationMs: optionalNumber(duration) };
}

function toRecord(fields: ReadonlyArray<string>): ShellSpoolRecord | null {
  const [kind, id = '', a = '', b = '', c = ''] = fields;
  if (!ENTRY_ID.test(id)) {
    return null;
  }
  if (kind === 'S') {
    return toStart(id, a, b, c);
  }
  return kind === 'E' ? toEnd(id, a, b) : null;
}

/**
 * Registros da fila: 5 campos terminados em NUL. Registro estranho é pulado; o último incompleto
 * (escrita pela metade) fica de fora.
 */
export function parseShellSpool(text: string): ShellSpoolRecord[] {
  const fields = text.split('\0');
  fields.pop();
  const records: ShellSpoolRecord[] = [];
  for (let start = 0; start + FIELDS <= fields.length; start += FIELDS) {
    const record = toRecord(fields.slice(start, start + FIELDS));
    if (record) {
      records.push(record);
    }
  }
  return records;
}
