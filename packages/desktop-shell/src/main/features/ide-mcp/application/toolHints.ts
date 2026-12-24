/**
 * Dicas que o Claude Code lê no `tools/list`: só leitura roda em paralelo com outras leituras; só
 * leitura ou idempotente pode ser repetida quando a conexão cai; `alwaysLoad` vem carregada sem
 * busca de ferramenta. Se o Claude ignorar as dicas, nada muda (R55): são só metadados.
 */
const READ_ONLY = new Set([
  'get_active_editor',
  'get_open_files',
  'get_editor_selection',
  'get_cursor_position',
  'get_active_file_content',
  'get_workspace_context',
  'get_diagnostics',
  'list_environment_resources',
  'check_edit',
  'check_video',
  'prepare_recording',
  'read_board',
  'list_tabs',
  'list_reminders'
]);

/** Muda algo, mas repetir com os mesmos argumentos dá o mesmo resultado. */
const IDEMPOTENT = new Set(['open_file', 'open_file_at_line', 'reveal_file', 'show_diff', 'open_local_app', 'browser_here', 'close_browser', 'save_session', 'use_session', 'convert_video_to_gif', 'update_reminder']);

/** Muda algo a cada chamada (repetir pode duplicar). */
const MUTATING = new Set([
  'apply_edit',
  'execute_ide_command',
  'draw_flow_on_board',
  'write_on_board',
  'erase_from_board',
  'finish_recording',
  'save_flow',
  'run_saved_flow',
  'click_smart',
  'scroll_page',
  'create_worktree',
  'open_tab',
  'add_reminder',
  'remove_reminder'
]);

/** As mais usadas (tool-usage.json e o fluxo de teste): vêm carregadas sem busca. Poucas, de propósito. */
const ALWAYS_LOAD = new Set(['open_file', 'get_workspace_context', 'apply_edit', 'open_local_app', 'run_saved_flow']);

/** Apaga algo da pessoa: o Claude Code pode pedir confirmação. */
const DESTRUCTIVE = new Set(['erase_from_board', 'remove_reminder']);

export const TOOL_HINT_GROUPS = { READ_ONLY, IDEMPOTENT, MUTATING, ALWAYS_LOAD } as const;

/** Campos extras da ferramenta no `tools/list`. */
export function toolHints(name: string): Record<string, unknown> {
  const readOnly = READ_ONLY.has(name);
  return {
    annotations: { readOnlyHint: readOnly, idempotentHint: readOnly || IDEMPOTENT.has(name), destructiveHint: DESTRUCTIVE.has(name) },
    ...(ALWAYS_LOAD.has(name) ? { _meta: { 'anthropic/alwaysLoad': true } } : {})
  };
}
