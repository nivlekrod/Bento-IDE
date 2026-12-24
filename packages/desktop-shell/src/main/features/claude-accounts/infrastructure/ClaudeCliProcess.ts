import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { type Readable, type Writable } from 'node:stream';
import { type ProcessTrees } from '../../../shared/processTrees';
import { programCall } from '../../../shared/programCall';

export interface ExecClaudeRequest {
  readonly binaryPath: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly onStdoutLine?: (line: string) => void;
}

export type ExecClaudeCliFn = (
  request: ExecClaudeRequest
) => Promise<{ readonly stdout: string; readonly stderr: string }>;

export interface ClaudeExecOptions {
  readonly processes: Pick<ProcessTrees, 'endChild'>;
  /** Maior pedido que ainda vai como argumento (`argumentLimit` do sistema). */
  readonly maxPromptBytes: number;
  readonly idleMs?: number;
}

const PROMPT_IN_STDIN = 'Responda ao pedido completo que está na entrada padrão.';

/** Pedido que não cabe na linha de comando do sistema vai pela entrada padrão (`cat pedido | claude -p "..."`). */
export function fitPrompt(args: ReadonlyArray<string>, maxBytes: number): { readonly args: ReadonlyArray<string>; readonly stdin: string | null } {
  const [flag, prompt = '', ...rest] = args;
  return flag === '-p' && Buffer.byteLength(prompt) > maxBytes ? { args: [flag, PROMPT_IN_STDIN, ...rest], stdin: prompt } : { args, stdin: null };
}

export function createClaudeExec(options: ClaudeExecOptions): ExecClaudeCliFn {
  return (request) => execClaude(request, options);
}

function execClaude(request: ExecClaudeRequest, options: ClaudeExecOptions): Promise<{ readonly stdout: string; readonly stderr: string }> {
  const { binaryPath, cwd, env, onStdoutLine } = request;
  const { args, stdin } = fitPrompt(request.args, options.maxPromptBytes);
  const call = programCall(binaryPath, args);
  return new Promise((resolve, reject) => {
    const child = spawn(call.program, [...call.args], {
      cwd,
      env: { ...env },
      stdio: [stdin === null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      windowsHide: true
    }) as ChildProcessByStdio<Writable | null, Readable, Readable>;
    // Claude que sai antes de ler tudo: o erro que vale é o dele, não o do cano fechado.
    child.stdin?.on('error', () => undefined).end(stdin);
    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    // Limite de INATIVIDADE: cada linha recebida (ação do Claude) reinicia a contagem.
    const armTimer = () =>
      setTimeout(() => {
        options.processes.endChild(child);
        reject(new Error('Tempo limite excedido (180s sem atividade) aguardando o Claude Code.'));
      }, options.idleMs ?? 180_000);
    let timer = armTimer();
    let pending = '';

    child.stdout.setEncoding('utf-8');
    child.stderr.setEncoding('utf-8');
    child.stdout.on('data', (chunk: string) => {
      stdoutChunks.push(chunk);
      clearTimeout(timer);
      timer = armTimer();
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      lines.forEach((line) => onStdoutLine?.(line));
    });
    child.stderr.on('data', (chunk: string) => stderrChunks.push(chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      // Última linha sem '\n' ficaria presa em `pending`; se for o `result`, o parser nunca o veria.
      if (pending.length > 0) {
        onStdoutLine?.(pending);
        pending = '';
      }
      const stdout = stdoutChunks.join('');
      const stderr = stderrChunks.join('');
      if (code !== 0) {
        const err = new Error(`Claude Code encerrou com código ${code ?? 'desconhecido'}.`) as Error & {
          stderr?: string;
        };
        err.stderr = stderr;
        reject(err);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}
