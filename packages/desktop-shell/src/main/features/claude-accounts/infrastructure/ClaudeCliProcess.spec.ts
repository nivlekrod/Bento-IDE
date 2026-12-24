import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isRunning, testArgumentLimit, testProcessTrees, windowsOnly } from '@bento/test-support';
import { createClaudeExec, fitPrompt } from './ClaudeCliProcess';

const execClaude = createClaudeExec({ processes: testProcessTrees, maxPromptBytes: 1000 });

/** Claude de mentira: devolve o que recebeu; com `mudo`, abre um filho e nunca mais fala. */
const FAKE_CLAUDE = `
const args = process.argv.slice(2);
if (args.includes('mudo')) {
  const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => 0, 1000)'], { stdio: 'ignore' });
  console.log(JSON.stringify([process.pid, child.pid]));
  setInterval(() => 0, 1000);
} else {
  let stdin = '';
  process.stdin.setEncoding('utf8').on('data', (chunk) => (stdin += chunk)).on('end', () => console.log(JSON.stringify({ args, stdin })));
}
`;

describe('processo do Claude no chat', () => {
  let dir: string;
  let claude: string;
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento chat ção-'));
    claude = path.join(dir, 'cli.js');
    await fs.writeFile(claude, FAKE_CLAUDE);
  });
  afterAll(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  const run = async (args: string[], options: { readonly cwd?: string } = {}): Promise<{ args: string[]; stdin: string }> => {
    const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
    return JSON.parse((await execClaude({ binaryPath: claude, args, cwd: options.cwd ?? dir, env })).stdout);
  };

  it('entrega ao callback a última linha mesmo sem quebra de linha final', async () => {
    const lines: string[] = [];
    await execClaude({
      binaryPath: process.execPath,
      args: ['-e', "process.stdout.write('primeira\\nultima-sem-quebra')"],
      cwd: process.cwd(),
      env: {},
      onStdoutLine: (line) => lines.push(line)
    });
    expect(lines).toEqual(['primeira', 'ultima-sem-quebra']);
  });

  it('o pedido chega inteiro: aspas, quebra de linha, % e acento, sem passar por shell', async () => {
    const prompt = 'Diga "olá"\n%PATH% & echo $HOME `ls` \\ ação';
    expect(await run(['-p', prompt, '--model', 'sonnet'])).toEqual({ args: ['-p', prompt, '--model', 'sonnet'], stdin: '' });
  });

  it('pedido maior que a linha de comando vai pela entrada padrão, inteiro', async () => {
    const prompt = `histórico "longo"\n${'ação '.repeat(20_000)}`;
    const { args, stdin } = await run(['-p', prompt, '--model', 'sonnet']);
    expect(stdin).toBe(prompt);
    expect([args[0], args.slice(2)]).toEqual(['-p', ['--model', 'sonnet']]);
    expect(args[1]).toMatch(/entrada padrão/);
  });

  it('o maior pedido que este sistema aceita como argumento chega mesmo, até só com aspas', async () => {
    const exec = createClaudeExec({ processes: testProcessTrees, maxPromptBytes: testArgumentLimit });
    const prompt = '"'.repeat(testArgumentLimit);
    const { stdout } = await exec({ binaryPath: claude, args: ['-p', prompt, '--model', 'sonnet'], cwd: dir, env: process.env as Record<string, string> });
    expect(JSON.parse(stdout)).toEqual({ args: ['-p', prompt, '--model', 'sonnet'], stdin: '' });
  });

  it('o limite é em bytes, e o que cabe continua no argumento', () => {
    expect(fitPrompt(['-p', 'aaaa', '-v'], 4)).toEqual({ args: ['-p', 'aaaa', '-v'], stdin: null });
    expect(fitPrompt(['-p', 'çãoa', '-v'], 4).stdin).toBe('çãoa');
    expect(fitPrompt(['--version'], 4)).toEqual({ args: ['--version'], stdin: null });
  });

  it('sem atividade, encerra o Claude e diz o motivo', async () => {
    const impatient = createClaudeExec({ processes: testProcessTrees, maxPromptBytes: 1000, idleMs: 1500 });
    const pids: number[] = [];
    const running = impatient({ binaryPath: claude, args: ['mudo'], cwd: dir, env: process.env as Record<string, string>, onStdoutLine: (line) => pids.push(...(JSON.parse(line) as number[])) });
    await expect(running).rejects.toThrow(/Tempo limite/);
    await expect.poll(() => isRunning(pids[0] ?? 0), { timeout: 5000 }).toBe(false);
    if (pids[1] && isRunning(pids[1])) {
      process.kill(pids[1]);
    }
  });

  windowsOnly('no Linux o Claude recebe SIGTERM e encerra os dele').it('sem atividade, os programas que o Claude abriu também saem', async () => {
    const impatient = createClaudeExec({ processes: testProcessTrees, maxPromptBytes: 1000, idleMs: 1500 });
    const pids: number[] = [];
    await impatient({ binaryPath: claude, args: ['mudo'], cwd: dir, env: process.env as Record<string, string>, onStdoutLine: (line) => pids.push(...(JSON.parse(line) as number[])) }).catch(() => undefined);
    expect(pids).toHaveLength(2);
    await expect.poll(() => pids.some(isRunning), { timeout: 5000 }).toBe(false);
  });
});
