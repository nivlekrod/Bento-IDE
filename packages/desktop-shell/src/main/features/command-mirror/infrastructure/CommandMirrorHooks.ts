import { type ClaudeHook } from '../../../shared/claudeHooks';

/**
 * Terminal de um comando: mostra o arquivo de espelho enquanto ele cresce; quando o Bento grava
 * `<arquivo>.done` (o comando acabou), mostra o fim, apaga os dois e sai: o tmux deixa a saída na
 * tela sem processo nenhum (`keepOutputOnExit`). Em segundo plano o `.done` nunca chega: a saída
 * segue até a pessoa fechar o terminal.
 */
export const MIRROR_TERMINAL_SCRIPT = `f="$1"
tail -n +1 -f "$f" 2>/dev/null &
t=$!
while [ ! -e "$f.done" ]; do sleep 0.2; done
sleep 0.4
kill "$t" 2>/dev/null
wait "$t" 2>/dev/null
cat "$f.done"
rm -f "$f" "$f.done"
`;

export type HookEntries = Record<string, ReadonlyArray<Record<string, unknown>>>;

/** PostToolUse das ferramentas do bento-browser: medição e captura dos passos para `save_flow`. */
export function browserToolHookEntries(notify: ClaudeHook): HookEntries {
  return { PostToolUse: [{ matcher: 'mcp__bento-browser__.*', hooks: [notify] }] };
}

/** Entradas do `--settings` (Pre, Post e PostFailure das ferramentas de shell) que mandam cada comando ao espelho. */
export function commandMirrorHookEntries(notify: ClaudeHook, shellTools: string): HookEntries {
  const entry = { matcher: shellTools, hooks: [notify] };
  return { PreToolUse: [entry], PostToolUse: [entry], PostToolUseFailure: [entry] };
}

/**
 * SessionStart (abrir, retomar, `/clear`, compactar): manda só o `session_id` da conversa aberta, para
 * a aba reabrir a conversa certa com `--resume` mesmo com outras abas na mesma pasta.
 */
export function conversationHookEntries(notify: ClaudeHook): HookEntries {
  return { SessionStart: [{ hooks: [notify] }] };
}

/** Junta hooks por evento (cada lado pode ter vários `matcher`). */
export function mergeHookEntries(...all: ReadonlyArray<HookEntries | null>): HookEntries {
  const merged: Record<string, Array<Record<string, unknown>>> = {};
  for (const hooks of all) {
    for (const [event, entries] of Object.entries(hooks ?? {})) {
      merged[event] = [...(merged[event] ?? []), ...entries];
    }
  }
  return merged;
}
