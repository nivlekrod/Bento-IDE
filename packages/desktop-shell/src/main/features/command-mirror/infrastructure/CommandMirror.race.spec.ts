import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_TOOLS_SETTINGS, type EnsureTerminalSessionRequest } from '@bento/core-domain';
import { ClaudeTaskOutputs } from './ClaudeTaskOutputs';
import { CommandMirror } from './CommandMirror';

const SESSION = '5f0c3c1e-0000-4000-8000-000000000001';
let root: string;

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento-corrida-')));
});

afterEach(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

function hook(phase: string, name: string, extra: Record<string, unknown> = {}) {
  return { hook_event_name: phase, session_id: SESSION, tool_use_id: name, tool_name: 'Bash', cwd: root, tool_input: { command: `echo ${name}` }, ...extra };
}

const ended = (name: string) => hook('PostToolUse', name, { tool_response: { stdout: name, stderr: '', interrupted: false } });

it('comando que termina enquanto se descobre de quem é cada arquivo ganha um terminal só, já encerrado', async () => {
  const tasks = path.join(root, '-proj', SESSION, 'tasks');
  fs.mkdirSync(tasks, { recursive: true });
  const files = ['um', 'dois'].map((name) => path.join(tasks, `${name}.output`));
  files.forEach((file) => fs.writeFileSync(file, 'saída'));
  const sessions: EnsureTerminalSessionRequest[] = [];
  const isDone = (index: number): boolean => fs.existsSync(path.join(root, 'espelho', `${sessions[index]?.sessionName}.log.done`));
  let asked = 0;
  const shellsOf = async (): Promise<ReadonlyMap<string, string>> => {
    asked += 1;
    if (asked === 1) {
      mirror.handle('tab-1', ended('dois'));
      await vi.waitFor(() => expect(sessions).toHaveLength(1));
    }
    return new Map(files.map((file) => [file, `bash -c echo ${path.basename(file, '.output')}`]));
  };
  const mirror = new CommandMirror({
    settings: async () => ({ ...DEFAULT_TOOLS_SETTINGS, mirrorReadOnlyCommands: true }),
    tabOf: async () => ({ tmuxSessionName: 'bento_proj_1_ab12', index: 1, portOffset: 0, workspaceDirectory: root }),
    outputs: new ClaudeTaskOutputs({ shellsOf }, () => [root]),
    terminals: { ensureSession: async (request) => void sessions.push(request), killSession: async () => undefined, listSessions: async () => sessions.map((session) => session.sessionName) },
    directory: path.join(root, 'espelho'),
    opened: () => undefined
  });

  mirror.handle('tab-1', hook('PreToolUse', 'um'));
  mirror.handle('tab-1', hook('PreToolUse', 'dois'));
  await vi.waitFor(() => expect(sessions.length).toBeGreaterThan(1), { timeout: 3000 });
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(sessions.map((_, index) => isDone(index))).toEqual([true, false]);

  mirror.handle('tab-1', ended('um'));
  await vi.waitFor(() => expect(isDone(1)).toBe(true), { timeout: 3000 });
});
