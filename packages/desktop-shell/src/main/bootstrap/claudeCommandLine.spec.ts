import { expect, it } from 'vitest';
import { DEFAULT_TOOLS_SETTINGS } from '@bento/core-domain';
import { buildClaudeCommand } from '../features/task-tabs/infrastructure/claudeCommand';
import { createClaudeHooks } from '../platform/claudeHooks';
import { windowsCommandLine } from '../shared/windowsCommandLine';

/** Limite do Windows para a linha de comando inteira, com o zero do fim. */
const WINDOWS_LIMIT = 32_767;

it('Claude da aba com tudo ligado, caminhos longos e o maior pedido inicial cabe na linha de comando do Windows', async () => {
  const file = `C:\\Users\\${'n'.repeat(150)}\\AppData\\Roaming\\bento\\arquivo`;
  const hooks = createClaudeHooks('win32', process.env);
  const notify = hooks.notify('http://127.0.0.1:54321/hooks/0123456789abcdef', file);
  const all = [hooks.recordTouch(file), await hooks.recordClaims(file), notify, notify, notify, notify];
  const cliSettings = { autoMemoryDirectory: file, hooks: { PostToolUse: all.map((hook) => ({ matcher: 'Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell', hooks: [hook] })) } };
  const settings = { ...DEFAULT_TOOLS_SETTINGS, browserEnabled: true, blockCompetingBrowsers: true };
  // 8000 é o máximo do `open_tab`; aspas são o que mais cresce na linha.
  const command = buildClaudeCommand(file, file, settings, { cliSettings, sessionId: '0'.repeat(36), initialPrompt: '"'.repeat(8000) });
  const line = command.kind === 'program' ? windowsCommandLine([command.run.program, ...command.run.args]) : '';
  expect(line.length).toBeGreaterThan(20_000);
  expect(line.length).toBeLessThan(WINDOWS_LIMIT);
});
