import { buildIdeGuidance, competingBrowserArgs, type SessionCommand, type ToolsSettingsDto, worktreeDenyRules } from '@bento/core-domain';
import { programCall } from '../../../shared/programCall';

export interface ConversationFlags {
  /** Conversa da aba a retomar (`--resume`); null = `--continue` da pasta. */
  readonly resumeId: string | null;
  /** Id da conversa nova (`--session-id`), também no fallback quando a retomada falha. */
  readonly sessionId: string | null;
}

/** Retomada falhou (conversa apagada, conta trocada): avisa no terminal e abre uma nova. */
const RESUME_FAILED_NOTICE = 'A conversa anterior desta aba não foi encontrada; abrindo uma nova.';

export interface ClaudeCommandOptions extends Partial<ConversationFlags> {
  readonly cliSettings?: Record<string, unknown> | null;
  readonly resume?: boolean;
  readonly paramRules?: boolean;
  /**
   * Pedido da aba aberta pelo `open_tab` (argumento posicional: `claude "<pedido>"` abre a sessão
   * interativa já com a mensagem, conferido no `claude --help`). Só na conversa nova, nunca na retomada.
   */
  readonly initialPrompt?: string;
}

/**
 * Só flags oficiais do CLI (`--continue`, `--resume`, `--session-id`, `--mcp-config`, `--disallowedTools`, `--no-chrome`,
 * `--append-system-prompt`, `--settings`): o binário do Claude Code segue sem modificação, e nada muda fora do Bento.
 * `--disallowedTools` recebe vários valores; a flag seguinte encerra a lista.
 * `--settings` com `autoMemoryDirectory` (documentado em "Storage location" da memória) põe a
 * memória de todas as abas e contas do projeto numa pasta só; `hooks` (PostToolUse) registra os
 * arquivos que o Claude tocou, para a ordem da Revisão.
 */
export function buildClaudeCommand(
  claudeBin: string,
  mcpConfig: string | null,
  settings: ToolsSettingsDto,
  options: ClaudeCommandOptions = {}
): SessionCommand {
  const { resume = false, resumeId = null, sessionId = null } = options;
  const flags = claudeFlags(mcpConfig, settings, options);
  // Pedido inicial (`open_tab`) logo depois do binário: as listas (`--disallowedTools`) comeriam o que viesse depois.
  const prompt = options.initialPrompt ? [options.initialPrompt] : [];
  const fresh = programCall(claudeBin, [...prompt, ...(sessionId ? ['--session-id', sessionId] : []), ...flags]);
  if (!resume) {
    return { kind: 'program', run: fresh };
  }
  // Sem conversa para continuar (pasta ou conta trocada), o CLI sai com erro: abre uma nova.
  return {
    kind: 'program',
    run: programCall(claudeBin, [...(resumeId ? ['--resume', resumeId] : ['--continue']), ...flags]),
    fallback: { run: fresh, notice: resumeId ? RESUME_FAILED_NOTICE : null }
  };
}

function claudeFlags(
  mcpConfig: string | null,
  settings: ToolsSettingsDto,
  { cliSettings = null, paramRules = true }: { readonly cliSettings?: Record<string, unknown> | null; readonly paramRules?: boolean }
): string[] {
  const flags: string[] = [];
  if (cliSettings) {
    flags.push('--settings', JSON.stringify(cliSettings));
  }
  // Sem --mcp-config não há bento-browser; CLI antigo leria a regra por parâmetro como a ferramenta inteira.
  const worktreeRules = worktreeDenyRules(mcpConfig !== null, paramRules);
  flags.push(...competingBrowserArgs({ ...settings, browserEnabled: settings.browserEnabled && mcpConfig !== null && paramRules }, worktreeRules));
  if (mcpConfig) {
    flags.push('--mcp-config', mcpConfig, '--append-system-prompt', buildIdeGuidance(settings));
  }
  return flags;
}
