import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_REMINDER_TEXT, MAX_REMINDER_TITLE, MAX_REMINDERS, Workspace } from '@bento/core-domain';
import { IDE_MCP_TOOLS } from '../../packages/desktop-shell/src/main/features/ide-mcp/application/IdeMcpTools';
import { TOOL_HINT_GROUPS } from '../../packages/desktop-shell/src/main/features/ide-mcp/application/toolHints';
import { REPO_ROOT } from './fitness-helpers';

const read = (rel: string): string => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
const TOOLS = 'packages/desktop-shell/src/main/features/ide-mcp/application/tools/ReminderTools.ts';
const CARDS = 'packages/core-domain/src/features/agents/domain/ReminderBoardCards.ts';
const SYNC = 'packages/core-domain/src/features/agents/domain/ReminderBoardSync.ts';
const USE_CASES = 'packages/core-domain/src/features/agents/application/WorkspaceRemindersUseCases.ts';
const SCHEMA = 'packages/desktop-shell/src/main/features/workspaces/infrastructure/WorkspaceRegistrySchema.ts';
const REMINDER_TOOLS = ['add_reminder', 'update_reminder', 'list_reminders', 'remove_reminder'];

describe('FF-80: lembretes do workspace viram cartões do Quadro ligados pelo id (R79)', () => {
  it('limites: título 40, texto 2000, 30 por workspace, iguais no domínio, no MCP e na tela', () => {
    expect([MAX_REMINDER_TITLE, MAX_REMINDER_TEXT, MAX_REMINDERS]).toEqual([40, 2000, 30]);
    expect(read(TOOLS)).toMatch(/max\(MAX_REMINDER_TITLE\)/);
    expect(read(TOOLS)).toMatch(/max\(MAX_REMINDER_TEXT\)/);
    expect(read('packages/desktop-shell/src/renderer/shared/ui/ReminderDetail.tsx')).toMatch(/maxLength=\{MAX_REMINDER_TEXT\}/);
  });

  it('só o workspace da aba que chama: o MCP nunca recebe workspace, caminho nem aba de fora', () => {
    const tools = IDE_MCP_TOOLS.filter((tool) => REMINDER_TOOLS.includes(tool.name));
    expect(tools.map((tool) => tool.name).sort()).toEqual([...REMINDER_TOOLS].sort());
    for (const tool of tools) {
      const properties = Object.keys((tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
      expect(properties.filter((name) => /workspace|tab|path|dir/i.test(name)), tool.name).toEqual([]);
    }
    expect(read(TOOLS)).toMatch(/\(context\.tabId[,)]/);
    expect(read(USE_CASES)).toMatch(/workspace: await this\.requireWorkspace\(tab\.workspaceId\)/);
    expect([...TOOL_HINT_GROUPS.READ_ONLY].filter((name) => REMINDER_TOOLS.includes(name))).toEqual(['list_reminders']);
  });

  it('ligação pelo id, nunca pelo texto: cartão e volta do Quadro usam id do elemento + customData', () => {
    const cards = read(CARDS);
    expect(cards).toMatch(/customData: \{ bentoReminder: \{ id: reminder\.id, part \} \}/);
    expect(cards).toMatch(/element\['id'\] === reminderElementId\(id, part\)/);
    // A volta do Quadro acha o lembrete pelo id do cartão; texto nunca escolhe qual lembrete muda.
    expect(read(SYNC)).toMatch(/const link = element\['isDeleted'\] === true \? null : reminderOf\(element\)/);
    expect(read(SYNC)).not.toMatch(/foldText|includes\(/);
    expect(read('packages/core-domain/src/features/agents/domain/BoardErase.ts')).toMatch(/isReminderElement\(item\)/);
  });

  it('migração: o registro antigo (tags de texto) continua sendo lido e nada se perde', () => {
    expect(read(SCHEMA)).toMatch(/z\.union\(\[z\.string\(\), reminderItemSchema\]\)/);
    const legacy = Workspace.rehydrate({ id: 'w', name: 'w', projects: [], createdAt: 'c', reminders: ['revisar PR', 'deploy'] });
    expect(legacy.ok && legacy.value.reminders.map((reminder) => [reminder.title, reminder.done])).toEqual([['revisar PR', false], ['deploy', false]]);
    const again = Workspace.rehydrate({ id: 'w', name: 'w', projects: [], createdAt: 'c', reminders: ['revisar PR'] });
    expect(again.ok && legacy.ok && again.value.reminders[0]?.id).toBe(legacy.ok ? legacy.value.reminders[0]?.id : null);
  });
});
