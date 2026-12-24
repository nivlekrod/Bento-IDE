import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { expectMode, windowsPending } from '@bento/test-support';
import { FileTouchLogAdapter, parseTouchLog, relativeInside } from './FileTouchLogAdapter';

const tempDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-touch-log-'));
  tempDirs.push(dir);
  return dir;
}

/** Roda o comando do hook como o Claude faz: `sh -c`, payload JSON no stdin. */
async function runHook(command: string, payload: unknown): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = execFile('/bin/sh', ['-c', command], (error) => (error ? reject(error) : resolve()));
    child.stdin?.end(JSON.stringify(payload));
  });
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

describe('registro de arquivos tocados pelo Claude (hook PostToolUse)', () => {
  windowsPending('M3', 'hook sem sh').it('o hook grava só o caminho, na ordem; conteúdo do Write nunca vai para o registro', async () => {
    const [baseDir, worktree] = [await tempDir(), await tempDir()];
    const log = new FileTouchLogAdapter(baseDir);
    const settings = (await log.hookSettings(worktree)) as {
      PostToolUse: Array<{ matcher: string; hooks: Array<{ command: string }> }>;
    };
    const entry = settings.PostToolUse[0];
    expect(entry?.matcher).toBe('Write|Edit|MultiEdit|NotebookEdit');
    const command = entry?.hooks[0]?.command ?? '';

    const write = (file: string, content: string) => ({
      session_id: 's',
      transcript_path: '/x/t.jsonl',
      hook_event_name: 'PostToolUse',
      tool_name: 'Write',
      tool_input: { file_path: path.join(worktree, file), content }
    });
    await runHook(command, write('b.ts', 'segredo "file_path": "/outro.ts"'));
    await runHook(command, write('relatório mensal.ts', 'x'));
    await runHook(command, write('b.ts', 'de novo'));
    await runHook(command, { tool_name: 'NotebookEdit', tool_input: { notebook_path: path.join(worktree, 'n.ipynb') } });
    await runHook(command, { tool_name: 'Bash', tool_input: { command: 'ls' } });

    const raw = await fs.readFile(log.logPath(worktree), 'utf-8');
    expect(raw).not.toContain('segredo');
    expectMode(log.logPath(worktree), 0o600);
    const touches = await log.read(worktree);
    expect([...touches.keys()]).toEqual(['b.ts', 'relatório mensal.ts', 'n.ipynb']);
    expect(touches.get('b.ts')?.count).toBe(2);

    await log.clear(worktree);
    expect((await log.read(worktree)).size).toBe(0);
  });

  it('cada pasta de aba tem o próprio registro (sem vazar entre abas)', async () => {
    const log = new FileTouchLogAdapter(await tempDir());
    expect(log.logPath('/w/aba-1')).not.toBe(log.logPath('/w/aba-2'));
  });

  it('primeira vez vale mesmo fora de ordem; linhas inválidas e fora da aba são ignoradas', () => {
    const touches = parseTouchLog('300\t/w/a.ts\n100\t/w/a.ts\nlixo\n200\t/fora/x.ts\n', (p) => relativeInside(['/w'], p));
    expect(touches.get('a.ts')).toEqual({ firstTouchedAtMs: 100, count: 2 });
    expect(touches.size).toBe(1);
  });
});

describe('caminho relativo à aba', () => {
  it('dentro, fora e a própria pasta', () => {
    expect(relativeInside(['/w'], '/w/src/a.ts')).toBe('src/a.ts');
    expect(relativeInside(['/w'], '/w2/a.ts')).toBeNull();
    expect(relativeInside(['/w'], '/w')).toBeNull();
    expect(relativeInside(['/real', '/w'], '/w/a.ts')).toBe('a.ts');
  });
});
