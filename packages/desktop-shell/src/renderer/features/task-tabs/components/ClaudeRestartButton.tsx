import { RotateCcw } from 'lucide-react';
import { ToolbarButton } from '../../../shared/ui';
import { type AppUpdateState, restartTooltip } from '../../app-release';
import { type ClaudePanelState } from '../hooks/useClaudePanelLayout';

/** Por que este Claude precisa reabrir (abriu antes da atualização do Bento), ou null. */
export function claudeReopenReason(claudeCli: ClaudePanelState): string | null {
  if (claudeCli.browserOutdated) {
    return 'Este Claude abriu antes da atualização do Bento e o navegador dele parou de funcionar.';
  }
  if (claudeCli.toolsOutdated) {
    const opened = claudeCli.toolsOutdated === 'anterior' ? 'numa versão anterior do Bento' : `no Bento v${claudeCli.toolsOutdated}`;
    return `Este Claude abriu ${opened} e não vê as ferramentas novas do bento-ide.`;
  }
  return null;
}

export interface ClaudeRestartButtonProps {
  readonly claudeCli: ClaudePanelState;
  /** Versão nova do Bento baixada: o único aviso dela é este ↺ (R75). */
  readonly appUpdate: Pick<AppUpdateState, 'pending' | 'byHand' | 'restarting' | 'error' | 'restartNow'>;
}

/**
 * ↺ do Claude CLI da aba. Normal: nova sessão com a conta e as ferramentas atuais. Laranja (aviso), nesta ordem:
 * versão nova do Bento baixada (o clique reinicia o Bento no mesmo lugar) ou Claude aberto antes da
 * atualização (o clique reabre na mesma conversa). Nada é automático.
 */
export function ClaudeRestartButton({ claudeCli, appUpdate }: ClaudeRestartButtonProps) {
  const { pending, byHand, restarting, error, restartNow } = appUpdate;
  if (pending) {
    return (
      <ToolbarButton
        icon={<RotateCcw size={12} strokeWidth={1.6} />}
        title={restartTooltip({ pending, byHand, restarting, error })}
        onClick={restartNow}
        testId="restart-claude-cli-button"
        tone="warning"
      />
    );
  }
  const reason = claudeReopenReason(claudeCli);
  if (reason) {
    return (
      <ToolbarButton
        icon={<RotateCcw size={12} strokeWidth={1.6} />}
        title={`${reason} Clique para reabrir o Claude na mesma conversa.`}
        onClick={claudeCli.reopenTerminalKeepingConversation}
        testId="restart-claude-cli-button"
        tone="warning"
      />
    );
  }
  return (
    <ToolbarButton
      icon={<RotateCcw size={12} strokeWidth={1.6} />}
      title="Reiniciar o Claude CLI da aba (encerra a conversa atual e abre uma nova com as ferramentas atuais)"
      onClick={claudeCli.restartTerminal}
      testId="restart-claude-cli-button"
    />
  );
}
