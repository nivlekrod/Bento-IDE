import { z } from 'zod';

/** Corpo que o hook das ferramentas de shell (PreToolUse, PostToolUse e PostToolUseFailure) manda ao Bento. */
const eventSchema = z.object({
  hook_event_name: z.enum(['PreToolUse', 'PostToolUse', 'PostToolUseFailure']),
  session_id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  tool_use_id: z.string().min(1).max(200),
  tool_name: z.enum(['Bash', 'PowerShell']),
  cwd: z.string().min(1).max(4096),
  tool_input: z.object({ command: z.string().min(1).max(200_000), run_in_background: z.boolean().optional() }),
  tool_response: z.unknown().optional(),
  /** Só no PostToolUseFailure: a saída do comando que falhou vem aqui (ex.: "Exit code 2\n..."). */
  error: z.string().optional(),
  is_interrupt: z.boolean().optional()
});

export type CommandHookPhase = 'start' | 'done' | 'failed';

export interface CommandHookEvent {
  readonly phase: CommandHookPhase;
  readonly sessionId: string;
  readonly toolUseId: string;
  readonly cwd: string;
  readonly command: string;
  /** Ferramenta do Claude que rodou o comando. */
  readonly shell: 'Bash' | 'PowerShell';
  readonly background: boolean;
  /** Só no fim: o que o Claude recebeu, para comando rápido demais para ser lido ao vivo. */
  readonly output: string | null;
  readonly interrupted: boolean;
  /** Comando que foi (ou passou) para segundo plano: a saída continua neste arquivo do Claude. */
  readonly backgroundTaskId: string | null;
}

const PHASES = { PreToolUse: 'start', PostToolUse: 'done', PostToolUseFailure: 'failed' } as const;

/** Evento válido ou null (o hook nunca recebe erro: o Bento só deixa de espelhar). */
export function parseCommandHookEvent(raw: unknown): CommandHookEvent | null {
  let event: z.infer<typeof eventSchema>;
  try {
    event = eventSchema.parse(raw);
  } catch {
    return null;
  }
  const response =
    event.hook_event_name === 'PostToolUseFailure'
      ? { output: event.error ?? null, interrupted: event.is_interrupt === true, backgroundTaskId: null }
      : responseFields(event.tool_response);
  return {
    phase: PHASES[event.hook_event_name],
    sessionId: event.session_id,
    toolUseId: event.tool_use_id,
    cwd: event.cwd,
    command: event.tool_input.command,
    shell: event.tool_name,
    background: event.tool_input.run_in_background === true || response.backgroundTaskId !== null,
    ...response
  };
}

function textField(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function responseFields(response: unknown): Pick<CommandHookEvent, 'output' | 'interrupted' | 'backgroundTaskId'> {
  if (typeof response === 'string') {
    return { output: response, interrupted: false, backgroundTaskId: null };
  }
  if (typeof response !== 'object' || response === null) {
    return { output: null, interrupted: false, backgroundTaskId: null };
  }
  const fields = response as Record<string, unknown>;
  const output = [textField(fields['stdout']), textField(fields['stderr'])].filter((part) => part.length > 0).join('\n');
  const taskId = fields['backgroundTaskId'];
  return {
    output,
    interrupted: fields['interrupted'] === true,
    backgroundTaskId: typeof taskId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(taskId) ? taskId : null
  };
}
