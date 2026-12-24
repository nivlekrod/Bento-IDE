import { describe, expect, it } from 'vitest';
import { describeMissingTools, ExternalToolsCheckAdapter } from './ExternalToolsCheckAdapter';

function probe(tmux: boolean, claude: string | null, chromium: string | null) {
  return new ExternalToolsCheckAdapter({
    installClaude: 'instalar-claude',
    hasTerminals: async () => tmux,
    findClaude: async () => claude,
    findChromium: async () => chromium
  });
}

describe('ExternalToolsCheckAdapter', () => {
  it('com tudo instalado, nada falta', async () => {
    expect(await probe(true, '/bin/claude', '/c/chrome').findMissing()).toEqual([]);
  });

  it('lista só o que falta, com o comando para instalar', async () => {
    const missing = await probe(false, '/bin/claude', null).findMissing();
    expect(missing.map((tool) => tool.name)).toEqual(['tmux (/usr/bin/tmux)', 'Chromium do Playwright']);
    expect(describeMissingTools(missing)).toBe(
      '• tmux (/usr/bin/tmux): sudo apt install tmux\n• Chromium do Playwright: npx playwright install chromium'
    );
  });

  it('sem claude, avisa o instalador deste sistema', async () => {
    const missing = await probe(true, null, '/c/chrome').findMissing();
    expect(missing).toEqual([{ name: 'Claude Code (claude)', install: 'instalar-claude' }]);
  });
});
