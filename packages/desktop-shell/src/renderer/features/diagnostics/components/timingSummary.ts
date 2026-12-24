import { type DiagnosticLogEntry } from '../../../../shared/contracts/diagnostics-ipc';

const LABELS: ReadonlyArray<readonly [string, string]> = [
  ['app.ready', 'App pronto'],
  ['window.ready', 'Janela pronta'],
  ['theia.backend_ready', 'Backend do Theia de pé'],
  ['view.loaded', 'View do Theia carregada'],
  ['tab.switch', 'Troca de aba'],
  ['tab.open', 'Criação de aba']
];

export interface TimingSummary {
  readonly event: string;
  readonly label: string;
  readonly count: number;
  readonly lastMs: number;
  readonly medianMs: number;
  readonly maxMs: number;
}

function msOf(entry: DiagnosticLogEntry): number | null {
  const ms = entry.details?.['ms'];
  return entry.scope === 'timing' && typeof ms === 'number' ? ms : null;
}

function median(values: ReadonlyArray<number>): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2);
}

/**
 * "Tempos da sessão": marcas desde a última abertura do app (`app.ready`), por passo. As entradas
 * vêm do log, da mais nova para a mais antiga.
 */
export function summarizeTimings(entries: ReadonlyArray<DiagnosticLogEntry>): TimingSummary[] {
  const lastStart = entries.findIndex((entry) => entry.scope === 'timing' && entry.event === 'app.ready');
  const session = lastStart === -1 ? entries : entries.slice(0, lastStart + 1);
  return LABELS.flatMap(([event, label]) => {
    const values = session.filter((entry) => entry.event === event).map(msOf).filter((ms): ms is number => ms !== null);
    if (values.length === 0) {
      return [];
    }
    return [{ event, label, count: values.length, lastMs: values[0] ?? 0, medianMs: median(values), maxMs: Math.max(...values) }];
  });
}

/** "850 ms", "2,4 s". */
export function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
}
