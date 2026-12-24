import { describe, expect, it } from 'vitest';
import { parseCommandHookEvent } from './CommandHookEvent';

/** Campos como o Claude Code 2.1 manda (capturados de uma sessão real). */
const BASE = {
  session_id: '84821223-06e1-4caf-aaeb-57421de94d2a',
  transcript_path: '/x.jsonl',
  cwd: '/tmp/pasta x',
  permission_mode: 'default',
  tool_name: 'Bash',
  tool_use_id: 'toolu_01',
  tool_input: { command: 'sleep 1; echo OLA', description: 'x' }
};

describe('parseCommandHookEvent', () => {
  it('começo, fim com a saída recebida e falha com o erro', () => {
    expect(parseCommandHookEvent({ ...BASE, hook_event_name: 'PreToolUse' })).toMatchObject({ phase: 'start', cwd: '/tmp/pasta x', command: 'sleep 1; echo OLA', background: false });
    expect(
      parseCommandHookEvent({ ...BASE, hook_event_name: 'PostToolUse', tool_response: { stdout: 'OLA', stderr: 'aviso', interrupted: false, isImage: false } })
    ).toMatchObject({ phase: 'done', output: 'OLA\naviso', interrupted: false });
    expect(
      parseCommandHookEvent({ ...BASE, hook_event_name: 'PostToolUseFailure', error: 'Exit code 2\nls: sem acesso', is_interrupt: false })
    ).toMatchObject({ phase: 'failed', output: 'Exit code 2\nls: sem acesso', interrupted: false });
  });

  it('segundo plano pelo pedido ou pela resposta', () => {
    expect(parseCommandHookEvent({ ...BASE, hook_event_name: 'PreToolUse', tool_input: { command: 'npm run dev', run_in_background: true } })?.background).toBe(true);
    expect(parseCommandHookEvent({ ...BASE, hook_event_name: 'PostToolUse', tool_response: { stdout: '', backgroundTaskId: 'b8xk2' } })).toMatchObject({ background: true, backgroundTaskId: 'b8xk2' });
  });

  it('no Windows o comando pode vir da ferramenta PowerShell, com os mesmos campos', () => {
    expect(parseCommandHookEvent({ ...BASE, hook_event_name: 'PreToolUse', tool_name: 'PowerShell', cwd: 'C:\\p x', tool_input: { command: 'Get-ChildItem' } })).toMatchObject({ phase: 'start', cwd: 'C:\\p x', command: 'Get-ChildItem' });
  });

  it('recusa outra ferramenta, sessão com caracteres estranhos e corpo vazio', () => {
    expect(parseCommandHookEvent({ ...BASE, hook_event_name: 'PreToolUse', tool_name: 'Write' })).toBeNull();
    expect(parseCommandHookEvent({ ...BASE, hook_event_name: 'PreToolUse', session_id: '../../etc' })).toBeNull();
    expect(parseCommandHookEvent(undefined)).toBeNull();
  });
});
