import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestSessions, testProcessMemory, type TestSessions } from '@bento/test-support';
import { type ProcessMemory, type ProcessRow } from '../../../shared/processMemory';
import { sumTreeRss, TabMemoryAdapter } from './TabMemoryAdapter';
import { parsePanePids } from './tmuxPanePids';

const MB = 1024 * 1024;
const row = (pid: number, ppid: number, megabytes: number, comm = 'x'): ProcessRow => ({ pid, ppid, rssBytes: megabytes * MB, comm });

describe('soma da RAM', () => {
  it('conta cada árvore uma vez só', () => {
    const rows = [row(10, 1, 10), row(11, 10, 5), row(12, 11, 2), row(20, 1, 9)];
    expect(sumTreeRss(rows, [11])).toBe(7 * MB);
    expect(sumTreeRss(rows, [11, 12, 404])).toBe(7 * MB);
    const seen = new Set<number>();
    expect(sumTreeRss(rows, [12], seen)).toBe(2 * MB);
    expect(sumTreeRss(rows, [11], seen)).toBe(5 * MB);
  });

  it('lê os panes por sessão', () => {
    expect([...parsePanePids('a\t10\na\t11\nb_claude\t12\n\nruim\n')]).toEqual([
      ['a', [10, 11]],
      ['b_claude', [12]]
    ]);
  });

  it('acha o navegador da aba pelo perfil, em qualquer navegador; o da pessoa não entra', async () => {
    const profiles = path.resolve('perfis');
    const args: Record<number, string[]> = {
      30: ['msedge', `--user-data-dir=${path.join(profiles, 't1')}`],
      31: ['msedge', '--type=gpu-process', `--user-data-dir=${path.join(profiles, 't1')}`],
      40: ['chrome', `--user-data-dir=${path.resolve('outro', 't1')}`]
    };
    const processes: ProcessMemory = {
      list: async () => [row(30, 1, 100, 'msedge.exe'), row(31, 30, 50, 'msedge.exe'), row(40, 1, 700, 'chrome.exe')],
      argsOf: async (pid) => args[pid] ?? []
    };
    const adapter = new TabMemoryAdapter({ processes, sessionPids: async () => new Map(), browserProfileRoot: profiles });
    expect((await adapter.memoryOfTabs([{ tabId: 't1', tabSessionName: 'bento_t_1' }])).get('t1')).toMatchObject({ browser: 150 * MB, total: 150 * MB });
  });
});

// Fluxo real, sem janela: sessões de verdade desta máquina, cada uma com um programa parado.
describe('TabMemoryAdapter com sessões reais', () => {
  let sessions: TestSessions;
  beforeAll(async () => {
    sessions = await openTestSessions();
  });
  afterAll(() => sessions.stop());

  it('soma a RAM por parte (terminal, Claude, terminais de comando) e dá zero para aba sem sessão', async () => {
    const run = { program: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'] };
    for (const name of ['bento_t_1', 'bento_t_1_claude', 'bento_t_1_cmd1', 'bento_t_1_cmd2']) {
      await sessions.terminals.ensureSession({ sessionName: name, workingDirectory: sessions.dir, tabIndex: 1, portOffset: 0, command: { kind: 'program', run } });
    }
    const adapter = new TabMemoryAdapter({ processes: testProcessMemory, sessionPids: sessions.processIds, browserProfileRoot: path.join(sessions.dir, 'browser') });
    const memory = await adapter.memoryOfTabs([
      { tabId: 't1', tabSessionName: 'bento_t_1' },
      { tabId: 't2', tabSessionName: 'bento_t_2' }
    ]);
    const t1 = memory.get('t1') ?? { terminal: 0, claude: 0, commandTerminals: 0, commandTerminalCount: 0, browser: 0, total: -1 };
    // Um Node parado passa de 10 MB: menos que isso seria só a casca da sessão.
    expect([t1.terminal, t1.claude, t1.commandTerminals].every((bytes) => bytes > 1 * MB)).toBe(true);
    expect(t1.commandTerminalCount).toBe(2);
    expect(t1.total).toBe(t1.terminal + t1.claude + t1.commandTerminals + t1.browser);
    expect(memory.get('t2')?.total).toBe(0);
  });
});
