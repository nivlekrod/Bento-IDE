/** Um comando do histórico da aba, como o main manda (`CommandHistoryEntryDto`). */
export interface CommandHistoryEntry {
  readonly id: string;
  readonly startedAt: number;
  readonly command: string;
  readonly cwd: string;
  readonly status: 'rodando' | 'ok' | 'erro' | 'interrompido' | 'fim' | 'desligado';
  readonly exitCode: number | null;
  readonly durationMs: number;
  readonly truncated: boolean;
  /** "Religar sozinho" depois de reiniciar o computador. */
  readonly autoRestart?: boolean;
  /** O main aceita "Religar sozinho" para este comando (perigosos chegam false). */
  readonly autoRestartAllowed?: boolean;
}

const STATUSES = new Set(['rodando', 'ok', 'erro', 'interrompido', 'fim', 'desligado']);

function isEntry(value: unknown): value is CommandHistoryEntry {
  const entry = value as Partial<CommandHistoryEntry> | null;
  return (
    typeof entry === 'object' &&
    entry !== null &&
    typeof entry.id === 'string' &&
    typeof entry.startedAt === 'number' &&
    typeof entry.command === 'string' &&
    typeof entry.cwd === 'string' &&
    STATUSES.has(entry.status ?? '') &&
    typeof entry.durationMs === 'number'
  );
}

/** Só a lista bem formada passa (resposta de um main antigo ou estranho vira lista vazia). */
export function historyEntries(value: unknown): ReadonlyArray<CommandHistoryEntry> {
  return Array.isArray(value) ? value.filter(isEntry) : [];
}

/** Ícone e texto do resultado: ✓ ok, ✗ erro (com o código), ■ interrompido, ● sem status. */
export function statusLabel(entry: CommandHistoryEntry): { readonly icon: string; readonly text: string } {
  switch (entry.status) {
    case 'ok':
      return { icon: '✓', text: 'Terminou' };
    case 'erro':
      return { icon: '✗', text: entry.exitCode === null ? 'Terminou com erro' : `Terminou com erro (código ${entry.exitCode})` };
    case 'interrompido':
      return { icon: '■', text: 'Interrompido' };
    case 'rodando':
      return { icon: '◌', text: 'Rodando' };
    case 'desligado':
      return { icon: '⏻', text: 'Interrompido pelo desligamento do computador' };
    default:
      return { icon: '●', text: 'Fim sem status' };
  }
}

/**
 * Topo do painel: os interrompidos pelo desligamento (com "Rodar de novo") e os que estão rodando
 * (para marcar "Religar sozinho" antes de um desligamento).
 */
export function pendingSections(entries: ReadonlyArray<CommandHistoryEntry>): {
  readonly interrupted: ReadonlyArray<CommandHistoryEntry>;
  readonly running: ReadonlyArray<CommandHistoryEntry>;
} {
  return { interrupted: entries.filter((entry) => entry.status === 'desligado'), running: entries.filter((entry) => entry.status === 'rodando') };
}

/** "0,4 s", "12 s", "3 min 05 s". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;
  if (seconds < 10) {
    return `${seconds.toFixed(1).replace('.', ',')} s`;
  }
  if (seconds < 60) {
    return `${Math.round(seconds)} s`;
  }
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)} min ${String(whole % 60).padStart(2, '0')} s`;
}

/** Fim da pasta, para caber na linha: "…/api/src" (o caminho inteiro vai na dica). */
export function shortFolder(cwd: string): string {
  const parts = cwd.split(/[\\/]/).filter((part) => part.length > 0);
  return parts.length <= 2 ? cwd : `…/${parts.slice(-2).join('/')}`;
}

/** Hora local "14:05:09". */
export function formatClock(epochMs: number): string {
  const date = new Date(epochMs);
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map((part) => String(part).padStart(2, '0')).join(':');
}

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
/** CSI (cores, cursor), OSC (título) e escapes de um caractere. */
const ANSI = new RegExp(`${ESC}\\[[0-?]*[ -/]*[@-~]|${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|${ESC}[@-Z\\\\-_]`, 'g');

/**
 * Saída gravada em texto puro: tira cores e movimentos de cursor (ANSI) e resolve `\r` de barra de
 * progresso (fica o último trecho da linha).
 */
export function plainOutput(raw: string): string {
  return raw
    .replace(ANSI, '')
    .split('\n')
    .map((line) => line.replace(/\r+$/, '').split('\r').pop() ?? '')
    .join('\n');
}
