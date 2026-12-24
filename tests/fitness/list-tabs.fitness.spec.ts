import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOL_HINT_GROUPS } from '../../packages/desktop-shell/src/main/features/ide-mcp/application/toolHints';
import { REPO_ROOT } from './fitness-helpers';

const ADAPTER = 'packages/desktop-shell/src/main/features/agents/infrastructure/TmuxTabSessionStateAdapter.ts';
const USE_CASE = 'packages/core-domain/src/features/agents/application/ListOpenTabsUseCase.ts';
const STATES = 'packages/core-domain/src/features/agents/domain/TabSessionStates.ts';
const TOOL = 'packages/desktop-shell/src/main/features/ide-mcp/application/tools/TabListTools.ts';

const read = (rel: string): string => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

describe('FF-77: list_tabs só lê, do registro, com uma chamada do tmux e sem tela nem ambiente (R76)', () => {
  it('só leitura: marcada assim no MCP e sem gravar registro, workspaces nem sessões', () => {
    expect(TOOL_HINT_GROUPS.READ_ONLY.has('list_tabs')).toBe(true);
    for (const rel of [USE_CASE, STATES, TOOL]) {
      expect(read(rel), rel).not.toMatch(/\.(save|saveMany|delete|saveOrder|ensureSession|killSessions?|createWorktree|openTab)\(/);
    }
    expect(read(ADAPTER)).not.toMatch(/kill-|new-session|send-keys|set-option|rename-session/);
  });

  it('uma chamada do tmux para todas as abas: um list-panes -a no adaptador e um readAll no caso de uso', () => {
    const adapter = read(ADAPTER);
    expect([...adapter.matchAll(/execFileAsync\(/g)]).toHaveLength(1);
    expect([...adapter.matchAll(/'list-panes', '-a'/g)]).toHaveLength(1);
    const useCase = read(USE_CASE);
    expect([...useCase.matchAll(/sessions\.readAll\(\)/g)]).toHaveLength(1);
    expect(useCase).toMatch(/Promise\.all\(\[this\.deps\.tabs\.findAll\(\), this\.deps\.workspaces\.findAll\(\), this\.deps\.sessions\.readAll\(\)\]\)/);
  });

  it('só abas do registro: a lista sai do findAll das abas, nunca das sessões do tmux', () => {
    const useCase = read(USE_CASE);
    expect(useCase).not.toMatch(/listSessions|bySession\.keys\(\)|for \(const \[?\w+.* of bySession/);
    expect(useCase).toMatch(/const scoped = input\.all \? registry : registry\.filter/);
  });

  it('sem tela, ambiente nem comando: formato só com sessão, pane morto e processo da frente, que não sai do adaptador', () => {
    const adapter = read(ADAPTER);
    expect(adapter).toContain(`const PANE_FORMAT = '#{session_name}\\t#{pane_dead}\\t#{pane_current_command}';`);
    expect(adapter).not.toMatch(/capture-pane|show-environment|showenv|pane_start_command|pane_current_path|pane_title|process\.env/);
    expect(read(STATES)).toMatch(/interface SessionPaneState \{\s*readonly session: string;[\s\S]*?readonly alive: boolean;[\s\S]*?readonly shellInFront: boolean;\s*\}/);
    expect(read(TOOL)).not.toMatch(/env|token|capture/i);
  });
});
