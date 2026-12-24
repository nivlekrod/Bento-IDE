import { describe, expect, it } from 'vitest';
import { formatClock, shortFolder, formatDuration, historyEntries, pendingSections, plainOutput, statusLabel, type CommandHistoryEntry } from './commandHistory.js';

const ENTRY: CommandHistoryEntry = { id: 'a', startedAt: 0, command: 'npm test', cwd: '/p', status: 'ok', exitCode: 0, durationMs: 400, truncated: false };

describe('histórico de comandos (painel "Comandos")', () => {
  it('lista do main: só entradas bem formadas', () => {
    expect(historyEntries([ENTRY, { id: 'b' }, null, 'x'])).toEqual([ENTRY]);
    expect(historyEntries(null)).toEqual([]);
  });

  it('resultado em texto, com o código quando o Claude informou', () => {
    expect(statusLabel(ENTRY)).toEqual({ icon: '✓', text: 'Terminou' });
    expect(statusLabel({ ...ENTRY, status: 'erro', exitCode: 2 }).text).toBe('Terminou com erro (código 2)');
    expect(statusLabel({ ...ENTRY, status: 'erro', exitCode: null }).text).toBe('Terminou com erro');
    expect(statusLabel({ ...ENTRY, status: 'interrompido' }).icon).toBe('■');
    expect(statusLabel({ ...ENTRY, status: 'fim' }).icon).toBe('●');
    expect(statusLabel({ ...ENTRY, status: 'rodando' }).text).toBe('Rodando');
    expect(statusLabel({ ...ENTRY, status: 'desligado' }).text).toBe('Interrompido pelo desligamento do computador');
  });

  it('topo do painel: interrompidos pelo desligamento e os que rodam agora', () => {
    const entries = historyEntries([
      { ...ENTRY, id: 'd', status: 'desligado', autoRestart: true, autoRestartAllowed: true },
      { ...ENTRY, id: 'r', status: 'rodando' },
      ENTRY
    ]);
    expect(entries).toHaveLength(3);
    const sections = pendingSections(entries);
    expect(sections.interrupted.map((entry) => entry.id)).toEqual(['d']);
    expect(sections.running.map((entry) => entry.id)).toEqual(['r']);
  });

  it('duração e hora curtas', () => {
    expect(formatDuration(400)).toBe('0,4 s');
    expect(formatDuration(12_300)).toBe('12 s');
    expect(formatDuration(185_000)).toBe('3 min 05 s');
    expect(formatClock(new Date(2026, 11, 23, 9, 5, 7).getTime())).toBe('09:05:07');
    expect(shortFolder('/home/x/proj/api/src')).toBe('…/api/src');
    expect(shortFolder('/proj/api')).toBe('/proj/api');
    expect(shortFolder('C:\\proj\\api\\src')).toBe('…/api/src');
  });

  it('saída sem cores nem barra de progresso, e CRLF não apaga a linha', () => {
    expect(plainOutput('\x1b[32mverde\x1b[0m\n')).toBe('verde\n');
    expect(plainOutput('progresso 1\rprogresso 2\rfim\n')).toBe('fim\n');
    expect(plainOutput('linha\r\noutra\r\n')).toBe('linha\noutra\n');
    expect(plainOutput('\x1b]0;título\x07texto')).toBe('texto');
  });
});
