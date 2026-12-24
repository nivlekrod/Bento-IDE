import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildIdeGuidance, DEFAULT_TOOLS_SETTINGS } from '@bento/core-domain';
import { collectFiles, REPO_ROOT } from './fitness-helpers';

const MAIN = path.join(REPO_ROOT, 'packages/desktop-shell/src/main');
const TASK_TABS = path.join(MAIN, 'features/task-tabs/infrastructure');
const read = (file: string): string => fs.readFileSync(file, 'utf8');

describe('FF-78: base do servidor com fetch e aviso; skills cedem à regra do projeto (R77)', () => {
  it('o fetch da base é curto e nunca pede senha nem host', () => {
    const source = read(path.join(TASK_TABS, 'baseStartPoint.ts'));
    const timeout = Number(/BASE_FETCH_TIMEOUT_MS = (\d+)/.exec(source)?.[1] ?? 'NaN');
    expect(timeout).toBeGreaterThan(0);
    expect(timeout).toBeLessThanOrEqual(10_000);
    expect(source).toContain("GIT_TERMINAL_PROMPT: '0'");
    expect(source).toContain("SSH_ASKPASS_REQUIRE: 'never'");
    expect(source).toContain('timeout: BASE_FETCH_TIMEOUT_MS');
  });

  it('toda worktree resolve a base pelo mesmo caminho, e nenhuma mensagem manda reconfigurar por causa do formato', () => {
    expect(read(path.join(TASK_TABS, 'GitCliWorktreeAdapter.ts'))).toContain('resolveBaseStartPoint(');
    const sources = collectFiles(MAIN, ['.ts']).filter((file) => !file.endsWith('.spec.ts'));
    expect(sources.filter((file) => /não existe mais\. Reconfigure/.test(read(file)))).toEqual([]);
    expect(read(path.join(REPO_ROOT, 'packages/core-domain/src/features/task-tabs/domain/TabHandoff.ts'))).toContain('checkBaseName(wish.baseBranch)');
  });

  it('o aviso da base chega à resposta do MCP (create_worktree e open_tab)', () => {
    const tools = read(path.join(MAIN, 'features/ide-mcp/application/tools/TabTools.ts'));
    expect(tools).toContain('noticesReport(created.notices)');
    expect(tools).toContain('noticesReport(notices)');
    expect(read(path.join(MAIN, 'bootstrap/buildTabHandoff.ts'))).toContain('output.created?.notices');
  });

  it('a orientação do Claude e a bento-abas dizem que o projeto manda e como abrir a aba da tarefa', () => {
    expect(buildIdeGuidance(DEFAULT_TOOLS_SETTINGS)).toContain('Regra do projeto vence a do Bento.');
    const abas = read(path.join(REPO_ROOT, 'packages/desktop-shell/resources/skills/bento-abas/SKILL.md'));
    for (const piece of ['## Quando o projeto tem fluxo próprio', 'origin/<branch>', '`warnings`', 'Leia o CLAUDE.md e as skills do projeto', '## Erros frequentes', 'nunca em loop']) {
      expect(abas).toContain(piece);
    }
  });
});
