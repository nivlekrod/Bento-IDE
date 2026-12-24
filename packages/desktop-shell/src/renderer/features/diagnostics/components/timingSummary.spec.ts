import { describe, expect, it } from 'vitest';
import { type DiagnosticLogEntry } from '../../../../shared/contracts/diagnostics-ipc';
import { formatMs, summarizeTimings } from './timingSummary';

let n = 0;
function timing(event: string, ms: number): DiagnosticLogEntry {
  n += 1;
  return { id: String(n), timestamp: '2026-12-23T00:00:00Z', level: 'info', scope: 'timing', event, message: '', details: { ms } };
}

describe('summarizeTimings', () => {
  it('só a sessão atual (desde o último app.ready), por passo, com última, mediana e máximo', () => {
    // Mais nova primeiro, como o log devolve.
    const entries = [
      timing('tab.switch', 120),
      timing('tab.switch', 900),
      timing('tab.switch', 300),
      timing('app.ready', 700),
      timing('tab.switch', 5000),
      timing('app.ready', 1500)
    ];
    expect(summarizeTimings(entries)).toEqual([
      { event: 'app.ready', label: 'App pronto', count: 1, lastMs: 700, medianMs: 700, maxMs: 700 },
      { event: 'tab.switch', label: 'Troca de aba', count: 3, lastMs: 120, medianMs: 300, maxMs: 900 }
    ]);
  });

  it('ignora o que não é marca de tempo', () => {
    const other: DiagnosticLogEntry = { id: 'x', timestamp: '', level: 'error', scope: 'task-tabs', event: 'tab.open', message: '' };
    expect(summarizeTimings([other])).toEqual([]);
    expect(formatMs(850)).toBe('850 ms');
    expect(formatMs(2400)).toBe('2,4 s');
  });
});
