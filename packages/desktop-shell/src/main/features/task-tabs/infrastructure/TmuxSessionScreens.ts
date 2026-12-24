import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { type SessionScreens } from './SessionTerminals';

const execFileAsync = promisify(execFile);

/** Separa as telas na saída de uma chamada só do tmux (sem `#`, não vira formato). */
const MARK = '@@bento-session-snapshot@@';
const LIST = ['list-sessions', '-F', '#{session_name}'];
const OUTPUT = { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true } as const;

type Choose = (names: ReadonlyArray<string>) => ReadonlyArray<string>;

/** Uma chamada do tmux para todas as telas: `capture-pane` de cada sessão, separadas pela marca. */
function captureArgs(names: ReadonlyArray<string>): string[] {
  return names.flatMap((name, index) => [...(index > 0 ? [';', 'display-message', '-p', MARK, ';'] : []), 'capture-pane', '-epJ', '-S', '-', '-t', name]);
}

const chosenFrom = (listed: string, choose: Choose): ReadonlyArray<string> => choose(listed.split('\n').filter((name) => name.length > 0));

function screensOf(names: ReadonlyArray<string>, raw: string): ReadonlyMap<string, string> {
  const parts = raw.split(`${MARK}\n`);
  if (parts.length !== names.length) {
    throw new Error('O tmux não devolveu todas as telas.');
  }
  return new Map(names.map((name, index) => [name, parts[index] ?? '']));
}

/** Telas lidas do tmux do Bento. */
export class TmuxSessionScreens implements SessionScreens {
  public constructor(
    private readonly socketPath: string,
    private readonly tmuxBinary: string = '/usr/bin/tmux'
  ) {}

  public async read(choose: Choose): Promise<ReadonlyMap<string, string>> {
    const run = async (args: ReadonlyArray<string>): Promise<string> => (await execFileAsync(this.tmuxBinary, ['-S', this.socketPath, ...args], OUTPUT)).stdout;
    const names = chosenFrom(await run(LIST), choose);
    return names.length > 0 ? screensOf(names, await run(captureArgs(names))) : new Map();
  }

  public readSync(choose: Choose): ReadonlyMap<string, string> {
    const run = (args: ReadonlyArray<string>): string => execFileSync(this.tmuxBinary, ['-S', this.socketPath, ...args], { ...OUTPUT, timeout: 5000 });
    const names = chosenFrom(run(LIST), choose);
    return names.length > 0 ? screensOf(names, run(captureArgs(names))) : new Map();
  }
}
