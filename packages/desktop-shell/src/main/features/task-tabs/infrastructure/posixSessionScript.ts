import { type EnsureTerminalSessionRequest, type ProgramCall, type SessionCommand } from '@bento/core-domain';
import { singleQuote } from '../../../shared/posixShell';

/** Roteiro de `sh` pronto: só o adaptador do tmux conhece. */
export type PosixCommand = SessionCommand | { readonly kind: 'posix'; readonly script: string };
export type PosixSessionRequest = Omit<EnsureTerminalSessionRequest, 'command'> & { readonly command?: PosixCommand };

/**
 * Terminal de um comando do Claude: mostra o arquivo de espelho enquanto ele cresce; quando o Bento
 * grava `<arquivo>.done` (o comando acabou), mostra o fim, apaga os dois e sai: o tmux deixa a saída
 * na tela sem processo nenhum (`keepOutputOnExit`). Em segundo plano o `.done` nunca chega: a saída
 * segue até a pessoa fechar o terminal.
 */
const FOLLOW_SCRIPT = `f="$1"
tail -n +1 -f "$f" 2>/dev/null &
t=$!
while [ ! -e "$f.done" ]; do sleep 0.2; done
sleep 0.4
kill "$t" 2>/dev/null
wait "$t" 2>/dev/null
cat "$f.done"
rm -f "$f" "$f.done"
`;

const call = ({ program, args }: ProgramCall): string => [program, ...args].map(singleQuote).join(' ');

/**
 * A pasta e o comando no topo (como o espelho), o comando no bash (o mesmo do Claude) e, no fim, o
 * código de saída. A tela fica com a saída depois que o comando termina.
 */
function rerunScript(cwd: string, command: string): string {
  const header = `printf '\\033[2m%s\\033[0m\\n\\033[1;35m❯\\033[0m %s\\n\\n' ${singleQuote(cwd)} ${singleQuote(command)}`;
  return `${header}; bash -c ${singleQuote(command)}; printf '\\n\\033[2m● fim (código %s)\\033[0m\\n' "$?"`;
}

/** Ao sair do programa, a sessão continua num shell em vez de fechar o terminal. */
function programScript({ run, fallback }: Extract<SessionCommand, { kind: 'program' }>): string {
  const steps = [call(run)];
  if (fallback) {
    const next = call(fallback.run);
    steps.push(fallback.notice === null ? next : `{ printf '\\n%s\\n\\n' ${singleQuote(fallback.notice)}; ${next}; }`);
  }
  return `${steps.join(' || ')}; exec "\${SHELL:-sh}" -l`;
}

/** Comando da sessão como roteiro de `sh`, o que o tmux roda. */
export function posixScript(command: PosixCommand): string {
  switch (command.kind) {
    case 'posix':
      return command.script;
    case 'follow':
      return call({ program: 'sh', args: ['-c', FOLLOW_SCRIPT, 'sh', command.file] });
    case 'rerun':
      return rerunScript(command.cwd, command.command);
    case 'program':
      return programScript(command);
  }
}
