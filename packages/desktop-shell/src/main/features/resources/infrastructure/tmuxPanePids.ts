import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Saída de `tmux list-panes -a -F '#{session_name}\t#{pane_pid}'`. */
export function parsePanePids(output: string): Map<string, number[]> {
  const bySession = new Map<string, number[]>();
  for (const line of output.split('\n')) {
    const [session, pid] = line.split('\t');
    if (session && pid && /^\d+$/.test(pid)) {
      bySession.set(session, [...(bySession.get(session) ?? []), Number(pid)]);
    }
  }
  return bySession;
}

/** Processo de cada sessão tmux do Bento. */
export async function readTmuxPanePids(socketPath: string, tmuxBinary = '/usr/bin/tmux'): Promise<Map<string, number[]>> {
  // Pane morto (saída de comando guardada na tela) não tem processo: o pid dele já pode ser de outro.
  const format = '#{session_name}\t#{?pane_dead,0,#{pane_pid}}';
  const { stdout } = await execFileAsync(tmuxBinary, ['-S', socketPath, 'list-panes', '-a', '-F', format], { windowsHide: true }).catch(() => ({ stdout: '' }));
  return parsePanePids(stdout);
}
