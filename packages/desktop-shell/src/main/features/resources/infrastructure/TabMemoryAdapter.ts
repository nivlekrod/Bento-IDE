import path from 'node:path';
import { claudeSessionName, isCommandSessionOf, type TabMemory, type TabMemoryGateway, type TabProcesses } from '@bento/core-domain';
import { type ProcessMemory, type ProcessRow } from '../../../shared/processMemory';

/**
 * Soma a RAM das árvores de processos a partir das raízes (cada processo conta uma vez). Com `seen`
 * de fora, várias somas seguidas não contam o mesmo processo duas vezes.
 */
export function sumTreeRss(rows: ReadonlyArray<ProcessRow>, roots: ReadonlyArray<number>, seenAcross?: Set<number>): number {
  const { children, rss } = processIndex(rows);
  const seen = seenAcross ?? new Set<number>();
  const counted: number[] = [];
  const pending = roots.filter((pid) => rss.has(pid));
  while (pending.length > 0) {
    const pid = pending.pop() ?? 0;
    if (!seen.has(pid)) {
      seen.add(pid);
      counted.push(pid);
      pending.push(...(children.get(pid) ?? []));
    }
  }
  return counted.reduce((total, pid) => total + (rss.get(pid) ?? 0), 0);
}

interface ProcessIndex {
  readonly children: ReadonlyMap<number, number[]>;
  readonly rss: ReadonlyMap<number, number>;
}

/** Índice da tabela montado uma vez por leitura: as várias somas por aba reusam (R70: < 50 ms com 20 abas). */
const indexes = new WeakMap<ReadonlyArray<ProcessRow>, ProcessIndex>();

function processIndex(rows: ReadonlyArray<ProcessRow>): ProcessIndex {
  const cached = indexes.get(rows);
  if (cached) {
    return cached;
  }
  const children = new Map<number, number[]>();
  for (const row of rows) {
    const siblings = children.get(row.ppid);
    if (siblings) {
      siblings.push(row.pid);
    } else {
      children.set(row.ppid, [row.pid]);
    }
  }
  const index = { children, rss: new Map(rows.map((row) => [row.pid, row.rssBytes])) };
  indexes.set(rows, index);
  return index;
}

export interface TabMemorySources {
  readonly processes: ProcessMemory;
  /** Processos de cada sessão de terminal viva. */
  readonly sessionPids: () => Promise<ReadonlyMap<string, ReadonlyArray<number>>>;
  readonly browserProfileRoot: string;
}

/** Chrome, Chromium, Edge e o Chromium sem janela do Playwright. */
const BROWSER = /chrom|msedge|headless/i;

/**
 * RAM dos processos de cada aba: as sessões dela (terminal e Claude, com tudo que rodam) e o
 * navegador headless dela (perfil `<perfis>/<aba>`). O Theia é um só para todas as abas e não entra.
 */
export class TabMemoryAdapter implements TabMemoryGateway {
  public constructor(private readonly sources: TabMemorySources) {}

  public async memoryOfTabs(tabs: ReadonlyArray<TabProcesses>): Promise<ReadonlyMap<string, TabMemory>> {
    const [rows, panes] = await Promise.all([this.sources.processes.list(), this.sources.sessionPids()]);
    const browsers = await this.browserRoots(rows);
    return new Map(tabs.map((tab) => [tab.tabId, this.partsOf(tab, rows, { panes, browsers })]));
  }

  /** Navegador primeiro (pode ser filho do MCP do Claude): cada processo entra numa parte só. */
  private partsOf(
    tab: TabProcesses,
    rows: ReadonlyArray<ProcessRow>,
    found: { readonly panes: ReadonlyMap<string, ReadonlyArray<number>>; readonly browsers: ReadonlyMap<string, number[]> }
  ): TabMemory {
    const seen = new Set<number>();
    const commandSessions = [...found.panes.keys()].filter((name) => isCommandSessionOf(tab.tabSessionName, name));
    const browser = sumTreeRss(rows, found.browsers.get(this.profileOf(tab.tabId)) ?? [], seen);
    const claude = sumTreeRss(rows, found.panes.get(claudeSessionName(tab.tabSessionName)) ?? [], seen);
    const commandTerminals = sumTreeRss(rows, commandSessions.flatMap((name) => found.panes.get(name) ?? []), seen);
    const terminal = sumTreeRss(rows, found.panes.get(tab.tabSessionName) ?? [], seen);
    return { claude, browser, commandTerminals, commandTerminalCount: commandSessions.length, terminal, total: claude + browser + commandTerminals + terminal };
  }

  private profileOf(tabId: string): string {
    return path.join(this.sources.browserProfileRoot, tabId.replace(/[^A-Za-z0-9_-]/g, '_'));
  }

  /** Processo principal de cada Chromium headless do Bento, pelo `--user-data-dir`. */
  private async browserRoots(rows: ReadonlyArray<ProcessRow>): Promise<Map<string, number[]>> {
    const found = new Map<string, number[]>();
    const candidates = rows.filter((row) => BROWSER.test(row.comm));
    const candidatePids = new Set(candidates.map((row) => row.pid));
    for (const row of candidates.filter((item) => !candidatePids.has(item.ppid))) {
      const args = await this.sources.processes.argsOf(row.pid);
      const profile = args.find((arg) => arg.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length);
      if (profile && path.dirname(profile) === this.sources.browserProfileRoot) {
        found.set(profile, [...(found.get(profile) ?? []), row.pid]);
      }
    }
    return found;
  }
}
