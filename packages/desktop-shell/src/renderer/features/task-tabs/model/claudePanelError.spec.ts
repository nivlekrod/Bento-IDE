import { describe, expect, it } from 'vitest';
import { claudePanelErrorAfter } from './claudePanelError';

describe('claudePanelErrorAfter', () => {
  it('a falha ao abrir segue à vista depois que o painel se fecha sozinho', () => {
    const failed = claudePanelErrorAfter(null, { visible: true, failure: 'Claude Code não encontrado.' });
    expect(claudePanelErrorAfter(failed, { visible: false, failure: null })).toBe('Claude Code não encontrado.');
  });

  it('abrir com sucesso apaga o motivo anterior', () => {
    expect(claudePanelErrorAfter('Claude Code não encontrado.', { visible: true, failure: null })).toBeNull();
  });
});
