import fs from 'node:fs/promises';
import {
  type ClaudeAuthKind,
  type ClaudeEffortLevel,
  type ClaudeModelId,
  normalizeClaudeModelId,
  type ResolvedExecutionCredentials
} from '@bento/core-domain';
import { type ChatActivity } from '../../../../shared/contracts/chat-ipc';
import { type ClaudeBinaryResolver } from './ClaudeBinaryResolver';
import { type ExecClaudeCliFn } from './ClaudeCliProcess';
import { ClaudeStreamParser, resolveReply } from './ClaudeStreamParser';

export type { ExecClaudeCliFn } from './ClaudeCliProcess';

export interface ClaudeConversationMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

export interface ClaudeExecutionContext {
  readonly credentials: ResolvedExecutionCredentials;
  readonly workingDirectory: string;
  readonly prompt: string;
  readonly systemPrompt?: string;
  /** Esforço de raciocínio; ausente = padrão do Claude Code. */
  readonly effort?: ClaudeEffortLevel;
  readonly mentions: ReadonlyArray<string>;
  readonly history: ReadonlyArray<ClaudeConversationMessage>;
  /** Recebe cada ação do Claude em tempo real (ferramentas, agentes). */
  readonly onActivity?: (activity: ChatActivity) => void;
}

export interface ClaudeExecutionStrategy {
  readonly authKind: ClaudeAuthKind;
  execute(context: ClaudeExecutionContext): Promise<string>;
}

function buildEnrichedPrompt(
  prompt: string,
  mentions: ReadonlyArray<string>,
  history: ReadonlyArray<ClaudeConversationMessage>,
  systemPrompt?: string
): string {
  const parts: string[] = [];
  if (systemPrompt && systemPrompt.trim().length > 0) {
    parts.push(`Instruções do sistema:\n${systemPrompt.trim()}`);
  }
  if (mentions.length > 0) {
    parts.push(`Contexto mencionado: ${mentions.map((m) => `@${m}`).join(', ')}`);
  }
  if (history.length > 0) {
    const recent = history
      .slice(-6)
      .map((item) => `${item.role === 'user' ? 'Usuário' : 'Assistente'}: ${item.content}`)
      .join('\n');
    parts.push(`Histórico recente:\n${recent}`);
  }
  parts.push(prompt);
  return parts.join('\n\n');
}

async function defaultDirectoryExists(dirPath: string): Promise<boolean> {
  try {
    const stats = await fs.stat(dirPath);
    return stats.isDirectory();
  } catch {
    return false;
  }
}

function formatCliError(error: unknown, streamErrorText = ''): string {
  const stderr =
    typeof error === 'object' && error !== null && 'stderr' in error
      ? String((error as { stderr?: unknown }).stderr ?? '').trim()
      : '';
  // Com código de saída != 0 e stderr vazio, o motivo real vem no evento `result` do stdout.
  const details = stderr.length > 0 ? stderr : streamErrorText.trim();
  if (details.length > 0) {
    return `Claude Code retornou erro: ${details}`;
  }
  const fallback = error instanceof Error ? error.message : 'Falha ao executar claude CLI.';
  return `Falha ao executar Claude Code (${fallback}). Verifique se o login OAuth desta conta foi concluído.`;
}

const ALLOWED_PERMISSION_MODES = ['auto', 'acceptEdits', 'bypassPermissions', 'dontAsk', 'plan', 'manual'];

/**
 * O chat roda `claude -p` (sem terminal), então ninguém consegue aprovar pedidos: tudo que não estivesse
 * liberado nas permissões era negado ("requires approval"). O modo `auto` decide sozinho: libera o
 * rotineiro (ler, curl em serviço citado, rodar testes) e barra o que parece destrutivo.
 * Dá para trocar com BENTO_CLAUDE_PERMISSION_MODE.
 */
export function resolvePermissionMode(env: Readonly<Record<string, string | undefined>>): string {
  const requested = env['BENTO_CLAUDE_PERMISSION_MODE'];
  return requested && ALLOWED_PERMISSION_MODES.includes(requested) ? requested : 'auto';
}

export class OAuthClaudeCliStrategy implements ClaudeExecutionStrategy {
  public readonly authKind = 'oauth_cli' as const;

  public constructor(
    private readonly binaryResolver: Pick<ClaudeBinaryResolver, 'findClaudeBinary'>,
    private readonly execClaude: ExecClaudeCliFn,
    private readonly directoryExists: (dirPath: string) => Promise<boolean> = defaultDirectoryExists
  ) {}

  public async execute(context: ClaudeExecutionContext): Promise<string> {
    if (!(await this.directoryExists(context.workingDirectory))) {
      throw new Error(
        `Diretório do projeto não encontrado no disco: "${context.workingDirectory}". Remova o projeto antigo da Workspace ou vincule a pasta correta.`
      );
    }

    const claudeBin = await this.binaryResolver.findClaudeBinary();
    if (!claudeBin) {
      throw new Error(
        'Claude Code CLI ("claude") não encontrado ou sem permissão de execução. Instale @anthropic-ai/claude-code ou use uma conta por API Token.'
      );
    }

    const fullPrompt = buildEnrichedPrompt(
      context.prompt,
      context.mentions,
      context.history,
      context.systemPrompt
    );
    const resolvedModel = normalizeClaudeModelId(context.credentials.model);
    const args = [
      '-p',
      fullPrompt,
      '--model',
      resolvedModel,
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--permission-mode',
      resolvePermissionMode(process.env),
      ...(context.effort ? ['--effort', context.effort] : [])
    ];

    const parser = new ClaudeStreamParser(context.workingDirectory);
    // Primeiro sinal imediato: o feed já mostra que o processo está subindo, antes de qualquer evento.
    context.onActivity?.({
      id: 'start',
      kind: 'status',
      label: 'Iniciando Claude Code',
      detail: '',
      state: 'running',
      parentId: null
    });
    const onLine = (line: string): void => {
      parser.push(line).forEach((activity) => context.onActivity?.(activity));
    };

    try {
      const { stdout } = await this.execClaude({
        binaryPath: claudeBin,
        args,
        cwd: context.workingDirectory,
        env: context.credentials.executionEnv.env,
        onStdoutLine: onLine
      });
      return resolveReply(parser, stdout, context.workingDirectory);
    } catch (error: unknown) {
      const outcome = parser.finish();
      throw new Error(formatCliError(error, outcome?.isError ? outcome.text : ''));
    }
  }
}

interface AnthropicApiResponse {
  readonly content?: ReadonlyArray<{ readonly type?: string; readonly text?: string }>;
  readonly error?: { readonly message?: string };
}

export type AnthropicFetchFn = (
  url: string,
  init: {
    readonly method: string;
    readonly headers: Record<string, string>;
    readonly body: string;
  }
) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}>;

export class AnthropicApiStrategy implements ClaudeExecutionStrategy {
  public readonly authKind = 'api_token' as const;

  public constructor(private readonly fetchFn: AnthropicFetchFn = fetch) {}

  public async execute(context: ClaudeExecutionContext): Promise<string> {
    const apiKey = context.credentials.executionEnv.env['ANTHROPIC_API_KEY'];
    if (!apiKey) {
      throw new Error('ANTHROPIC_API_KEY ausente para esta conta API Token.');
    }

    const userPrompt = buildEnrichedPrompt(context.prompt, context.mentions, []);
    const messages = [
      ...context.history.slice(-8).map((item) => ({ role: item.role, content: item.content })),
      { role: 'user' as const, content: userPrompt }
    ];

    const payload: Record<string, unknown> = {
      model: normalizeClaudeModelId(context.credentials.model) as ClaudeModelId,
      max_tokens: 2048,
      messages
    };
    if (context.systemPrompt && context.systemPrompt.trim().length > 0) {
      payload['system'] = context.systemPrompt.trim();
    }

    const response = await this.fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify(payload)
    });

    const parsed = (await response.json()) as AnthropicApiResponse;
    if (!response.ok) {
      throw new Error(
        parsed.error?.message ?? `Erro HTTP ${response.status} na API da Anthropic.`
      );
    }

    const textBlocks = (parsed.content ?? [])
      .filter((block) => block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text ?? '');
    return textBlocks.join('\n').trim() || 'Resposta vazia da API da Anthropic.';
  }
}
