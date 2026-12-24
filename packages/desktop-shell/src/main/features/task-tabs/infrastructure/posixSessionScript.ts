import { type ProgramCall, type SessionCommand } from '@bento/core-domain';
import { singleQuote } from '../../../shared/posixShell';

const call = ({ program, args }: ProgramCall): string => [program, ...args].map(singleQuote).join(' ');

/**
 * Comando da sessão como roteiro de `sh`, o que o tmux roda. Ao sair do programa, a sessão continua
 * num shell em vez de fechar o terminal.
 */
export function posixScript(command: SessionCommand): string {
  if (command.kind === 'posix') {
    return command.script;
  }
  const { run, fallback } = command;
  const steps = [call(run)];
  if (fallback) {
    const next = call(fallback.run);
    steps.push(fallback.notice === null ? next : `{ printf '\\n%s\\n\\n' ${singleQuote(fallback.notice)}; ${next}; }`);
  }
  return `${steps.join(' || ')}; exec "\${SHELL:-sh}" -l`;
}
