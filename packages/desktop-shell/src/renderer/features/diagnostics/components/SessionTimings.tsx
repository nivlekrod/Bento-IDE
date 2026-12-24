import { type DiagnosticLogEntry } from '../../../../shared/contracts/diagnostics-ipc';
import { formatMs, summarizeTimings } from './timingSummary';

/** Resumo "Tempos da sessão" no topo dos logs (some quando ainda não há marca). */
export function SessionTimings({ entries }: { readonly entries: ReadonlyArray<DiagnosticLogEntry> }) {
  const timings = summarizeTimings(entries);
  if (timings.length === 0) {
    return null;
  }
  return (
    <section data-testid="diagnostics-session-timings" className="mb-3 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
      <h3 className="text-[11px] font-semibold text-zinc-200">Tempos da sessão</h3>
      <ul className="mt-2 space-y-1">
        {timings.map((timing) => (
          <li key={timing.event} className="flex items-center gap-3 text-[11px]">
            <span className="flex-1 text-zinc-300">{timing.label}</span>
            <span className="w-24 text-right font-mono text-zinc-100" title="Última vez">
              {formatMs(timing.lastMs)}
            </span>
            <span className="w-32 text-right font-mono text-zinc-500" title="Mediana e máximo nesta sessão">
              {timing.count > 1 ? `mediana ${formatMs(timing.medianMs)}` : ''}
            </span>
            <span className="w-20 text-right font-mono text-zinc-500">{timing.count > 1 ? `máx ${formatMs(timing.maxMs)}` : ''}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
