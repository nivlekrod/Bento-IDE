import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type ClaudePanelState } from '../hooks/useClaudePanelLayout';
import { ClaudeRestartButton, type ClaudeRestartButtonProps } from './ClaudeRestartButton';

function cli(patch: Partial<ClaudePanelState>): ClaudePanelState {
  return { browserOutdated: false, toolsOutdated: null, restartTerminal: () => undefined, reopenTerminalKeepingConversation: () => undefined, ...patch } as unknown as ClaudePanelState;
}

const UP_TO_DATE: ClaudeRestartButtonProps['appUpdate'] = { pending: null, byHand: false, restarting: false, error: null, restartNow: () => undefined };

function render(patch: Partial<ClaudePanelState>, appUpdate: Partial<ClaudeRestartButtonProps['appUpdate']> = {}): string {
  return renderToStaticMarkup(<ClaudeRestartButton claudeCli={cli(patch)} appUpdate={{ ...UP_TO_DATE, ...appUpdate }} />);
}

describe('Claude aberto antes da atualização do Bento (R75)', () => {
  it('o ↺ fica laranja e explica que reabre na mesma conversa', () => {
    const html = render({ toolsOutdated: '0.1.44' });
    expect(html).toContain('data-testid="restart-claude-cli-button"');
    expect(html).toContain('amber');
    expect(html).toContain('no Bento v0.1.44');
    expect(html).toContain('mesma conversa');
    expect(render({ toolsOutdated: 'anterior' })).toContain('numa versão anterior do Bento');
    expect(render({ browserOutdated: true })).toContain('navegador dele parou');
  });

  it('sem aviso, o ↺ é o normal (nova conversa), sem laranja', () => {
    const html = render({});
    expect(html).toContain('abre uma nova');
    expect(html).not.toContain('amber');
  });
});

describe('Versão nova do Bento baixada: o aviso é só o ↺ (R75)', () => {
  it('o ↺ fica laranja, diz a versão e reinicia o Bento no mesmo lugar', () => {
    const html = render({}, { pending: '0.1.46' });
    expect(html).toContain('amber');
    expect(html).toContain('Bento v0.1.46 pronto. Clique para reiniciar o Bento no mesmo lugar (terminais e Claude seguem rodando).');
  });

  it('no Portable, que não se troca sozinho, a dica é a da página de download', () => {
    expect(render({}, { pending: '0.1.46', byHand: true })).toContain('Bento v0.1.46 disponível. Clique para abrir a página de download.');
  });

  it('vence o aviso do Claude desatualizado, que volta depois do reinício', () => {
    const html = render({ toolsOutdated: '0.1.44' }, { pending: '0.1.46' });
    expect(html).toContain('Bento v0.1.46 pronto');
    expect(html).not.toContain('mesma conversa');
  });

  it('o clique chama o reinício do Bento; a falha aparece na dica', () => {
    let restarted = 0;
    const element = ClaudeRestartButton({ claudeCli: cli({}), appUpdate: { ...UP_TO_DATE, pending: '0.1.46', restartNow: () => (restarted += 1) } });
    (element as { props: { onClick: () => void } }).props.onClick();
    expect(restarted).toBe(1);
    expect(render({}, { pending: '0.1.46', error: 'Não deu para guardar onde você estava' })).toContain('title="Não reiniciou: Não deu para guardar onde você estava"');
  });
});
