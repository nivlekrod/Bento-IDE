import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runClaudeHook, testClaudeHooks, windowsOnly } from '@bento/test-support';
import { createClaudeHooks } from './claudeHooks';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

async function tempLog(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bento hooks d'ação-"));
  dirs.push(dir);
  return path.join(dir, 'aba.log');
}

describe('hooks do Claude no Linux', () => {
  const linux = createClaudeHooks('linux', {});

  it('o texto que o Claude recebe é o de sempre', async () => {
    expect(linux.shellTools).toBe('Bash');
    expect(linux.notify('http://127.0.0.1:1/h', "/c/d'x")).toEqual({
      type: 'command',
      command: "curl -s -m 2 -o /dev/null -H @'/c/d'\\''x' -H 'Content-Type: application/json' --data-binary @- 'http://127.0.0.1:1/h' >/dev/null 2>&1; exit 0",
      timeout: 5
    });
    expect(linux.recordTouch('/r/a.log')).toEqual({
      type: 'command',
      command:
        `umask 077; p=$(grep -o -E '"(file_path|notebook_path)" *: *"[^"]*"' | head -n 1 | sed -E 's/^[^:]*: *"//; s/"$//'); ` +
        `[ -n "$p" ] && printf '%s\\t%s\\n' "$(date +%s%3N)" "$p" >> '/r/a.log'; exit 0`,
      timeout: 5
    });
    const log = await tempLog();
    const quoted = (file: string): string => `'${file.replace(/'/g, `'\\''`)}'`;
    expect(await linux.recordClaims(log)).toEqual({ type: 'command', command: `sh ${quoted(path.join(path.dirname(log), 'bash-claims-hook.sh'))} ${quoted(log)}`, timeout: 5 });
  });
});

describe('hooks do Claude no Windows', () => {
  const windows = createClaudeHooks('win32', { SystemRoot: 'C:\\Windows' });

  it('nenhum passa por shell: programa do próprio Windows com argumentos, e o que abre PowerShell não segura o Claude', async () => {
    const all = [windows.notify('http://127.0.0.1:1/h', 'C:\\x'), windows.recordTouch('C:\\r\\a.log'), await windows.recordClaims('C:\\r\\a.log')];
    expect(all.map((hook) => [hook.command, hook.async === true])).toEqual([
      ['C:\\Windows\\System32\\curl.exe', false],
      ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', true],
      ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', true]
    ]);
    // Aspas duplas dependem de como quem abre monta a linha; acento, da página de código.
    for (const hook of all.slice(1)) {
      expect(hook.args?.at(-1)).toMatch(/^[^"\u0080-\uffff]+$/);
    }
    expect(windows.shellTools).toBe('Bash|PowerShell');
  });
});

describe('hook que grava o arquivo tocado', () => {
  it('vários ao mesmo tempo não se atropelam, com acento e emoji no caminho', async () => {
    const log = await tempLog();
    const files = Array.from({ length: 6 }, (_, index) => path.join(path.dirname(log), `relatório 🗂 ${index}.ts`));
    const results = await Promise.all(files.map((file) => runClaudeHook(testClaudeHooks.recordTouch(log), { tool_input: { file_path: file, content: 'ação' } })));
    expect(results.every(({ code, stdout, stderr }) => code === 0 && stdout === '' && stderr === '')).toBe(true);
    const lines = (await fs.readFile(log, 'utf-8')).trimEnd().split('\n').map((line) => line.split('\t'));
    expect(lines.map(([, file]) => file).sort()).toEqual([...files].sort());
    expect(lines.every(([time]) => Math.abs(Number(time) - Date.now()) < 60_000)).toBe(true);
  }, 20_000);

  it('evento estranho ou pasta que sumiu: sai com 0, mudo', async () => {
    const gone = path.join(path.dirname(await tempLog()), 'sumiu', 'aba.log');
    const results = await Promise.all([
      runClaudeHook(testClaudeHooks.recordTouch(gone), 'lixo'),
      runClaudeHook(await windowsSafeClaims(), { cwd: 1 })
    ]);
    expect(results).toMatchObject([{ code: 0, stdout: '', stderr: '' }, { code: 0, stdout: '', stderr: '' }]);
  }, 20_000);
});

const windowsSafeClaims = async () => testClaudeHooks.recordClaims(await tempLog());

windowsOnly('arquivo preso por outro programa').describe('registro preso por um instante', () => {
  it('o hook tenta de novo e a linha entra', async () => {
    const log = await tempLog();
    const { spawn } = await import('node:child_process');
    const holder = spawn('powershell.exe', ['-NoProfile', '-Command', "$f = [IO.File]::Open($env:LOG, 'OpenOrCreate', 'ReadWrite', 'None'); 'preso'; Start-Sleep -Milliseconds 900; $f.Close()"], { env: { ...process.env, LOG: log }, windowsHide: true });
    await new Promise((resolve) => holder.stdout.once('data', resolve));
    await runClaudeHook(testClaudeHooks.recordTouch(log), { tool_input: { file_path: 'C:\\a.ts' } });
    expect(await fs.readFile(log, 'utf-8')).toMatch(/^\d+\tC:\\a\.ts\n$/);
  }, 20_000);
});
