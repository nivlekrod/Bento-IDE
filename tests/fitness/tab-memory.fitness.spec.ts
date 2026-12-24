import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './fitness-helpers';
import { productionSources } from './fitness-sources';

const PROCESS_READER = 'packages/desktop-shell/src/main/platform/processMemory.ts';
const SESSION_READER = 'packages/desktop-shell/src/main/features/resources/infrastructure/tmuxPanePids.ts';
const USE_CASE = 'packages/core-domain/src/features/agents/application/ReadTabsMemoryUseCase.ts';
const HOOK = 'packages/desktop-shell/src/renderer/features/agents/hooks/useTabsMemory.ts';
const OVERVIEW_PROBE = 'packages/desktop-shell/src/main/features/agents/infrastructure/TmuxAgentProbe.ts';

const read = (rel: string): string => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

describe('FF-70: memória por aba sem pesar a Central de Agentes (R70)', () => {
  it('uma leitura para todas as abas: um list-panes -a e um ps, nunca um por aba', () => {
    expect([...read(SESSION_READER).matchAll(/'list-panes', '-a'/g)]).toHaveLength(1);
    expect([...read(PROCESS_READER).matchAll(/'\/bin\/ps'/g)]).toHaveLength(1);
    expect(read(USE_CASE)).toMatch(/memoryOfTabs\(tabs\.map\(/);
  });

  it('só o leitor de processos lê RSS; a lista de 2 s da Central segue sem memória', () => {
    const readers = productionSources()
      .filter((file) => !/\.spec\.tsx?$/.test(file.rel) && /rss=/.test(file.content))
      .map((file) => file.rel);
    expect(readers).toEqual([PROCESS_READER]);
    expect(read(OVERVIEW_PROBE)).not.toMatch(/rss/);
  });

  it('cadência própria de 10 s, com cache no main e só com a Central aberta', () => {
    expect(read(USE_CASE)).toMatch(/TAB_MEMORY_TTL_MS = 10_000/);
    const hook = read(HOOK);
    expect(hook).toMatch(/MEMORY_POLL_MS = 10_000/);
    expect(hook).toMatch(/if \(!open\) \{\s*return undefined;/);
  });
});
