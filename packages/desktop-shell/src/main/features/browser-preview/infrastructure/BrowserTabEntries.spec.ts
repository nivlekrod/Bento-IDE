import { describe, expect, it } from 'vitest';
import { testProcessTrees } from '@bento/test-support';
import { BrowserTabEntries } from './BrowserTabEntries';

function entries(stored: Record<string, number | null>, offsets: Record<string, number> = {}) {
  return new BrowserTabEntries({
    findBinary: async () => '/bin/false', processes: testProcessTrees,
    profileRoot: '/tmp/bento-entries-spec',
    resolvePortOffset: async (tabId) => offsets[tabId] ?? 40,
    storedPort: async (tabId) => stored[tabId] ?? null
  });
}

describe('BrowserTabEntries', () => {
  it('volta na porta que o Claude da aba já conhece, mesmo que outra aba peça a mesma base', async () => {
    const list = entries({ a: 39341 });
    expect((await list.getOrCreate('a')).port).toBe(39341);
    expect((await list.getOrCreate('b')).port).toBe(39340);
  });

  it('sem porta gravada usa 39300 + portOffset e pula as portas já usadas', async () => {
    const list = entries({});
    expect((await list.getOrCreate('a')).port).toBe(39340);
    expect((await list.getOrCreate('b')).port).toBe(39341);
  });

  it('chamadas simultâneas da mesma aba criam uma entrada só', async () => {
    const list = entries({});
    const [first, second] = await Promise.all([list.getOrCreate('a'), list.getOrCreate('a')]);
    expect(first).toBe(second);
    expect(list.size).toBe(1);
  });

  it('falha ao ler a porta gravada cai na porta calculada', async () => {
    const list = new BrowserTabEntries({
      findBinary: async () => '/bin/false', processes: testProcessTrees,
      profileRoot: '/tmp/bento-entries-spec',
      resolvePortOffset: async () => 7,
      storedPort: async () => Promise.reject(new Error('sem arquivo'))
    });
    expect((await list.getOrCreate('a')).port).toBe(39307);
  });

  it('Claude vivo manda: a aba volta na porta que o MCP dela chama, mesmo com outra gravada', async () => {
    const list = new BrowserTabEntries({
      findBinary: async () => '/bin/false', processes: testProcessTrees,
      profileRoot: '/tmp/bento-entries-spec',
      resolvePortOffset: async () => 60,
      storedPort: async () => 39361,
      livePorts: async () => [39360]
    });
    expect((await list.getOrCreate('a')).port).toBe(39360);
  });

  it('várias abas em workspaces diferentes com a mesma porta gravada: cada uma fica com a sua', async () => {
    // Caso real: boss2-0 aba 4 e flake-ia aba 4 gravaram 39360; o Claude vivo da boss2-0 chama 39360.
    const live: Record<string, number[]> = { boss4: [39360], flake1: [39300] };
    const list = new BrowserTabEntries({
      findBinary: async () => '/bin/false', processes: testProcessTrees,
      profileRoot: '/tmp/bento-entries-spec',
      resolvePortOffset: async (tabId) => (tabId.endsWith('1') ? 0 : 60),
      storedPort: async (tabId) => ({ boss4: 39360, flakeIa4: 39360, flake1: 39300, copa1: 39300 })[tabId] ?? null,
      livePorts: async (tabId) => live[tabId] ?? [],
      livePortsOfOtherTabs: async (tabId) => Object.entries(live).flatMap(([tab, ports]) => (tab === tabId ? [] : ports))
    });
    // As sem Claude vivo abrem primeiro e mesmo assim não tomam a porta das vivas.
    const flakeIa4 = await list.getOrCreate('flakeIa4');
    const copa1 = await list.getOrCreate('copa1');
    const boss4 = await list.getOrCreate('boss4');
    const flake1 = await list.getOrCreate('flake1');
    expect(boss4.port).toBe(39360);
    expect(flake1.port).toBe(39300);
    expect(flakeIa4.port).not.toBe(39360);
    expect(copa1.port).not.toBe(39300);
    expect(new Set(list.takenPorts()).size).toBe(4);
  });
});
