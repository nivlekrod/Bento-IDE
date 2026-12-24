import path from 'node:path';
import { type EnsureTerminalSessionRequest } from '@bento/core-domain';
import { singleQuote } from '../../../shared/posixShell';

/** Onde estão o roteiro que abre o shell com o hook e a fila dos comandos (R71). */
export interface ShellHistoryLaunch {
  readonly launcher: string;
  readonly spoolDir: string;
}

/** Sessões do Claude e dos comandos dele nunca recebem o hook: só o terminal comum `<aba>`. */
const NOT_REGULAR = /_(claude|cmd\d+)$/;

/**
 * Terminal comum da aba (sem comando, sem `keepOutputOnExit`, nome sem sufixo): abre pelo roteiro
 * do hook e diz a ele o arquivo da aba. Sem o roteiro (pasta sumiu), abre o shell de login como
 * antes: o terminal nunca quebra por causa da gravação (R55).
 */
export function withShellHistory(request: EnsureTerminalSessionRequest, launch: ShellHistoryLaunch | undefined): EnsureTerminalSessionRequest {
  if (!launch || request.command !== undefined || request.keepOutputOnExit === true || NOT_REGULAR.test(request.sessionName)) {
    return request;
  }
  const launcher = singleQuote(launch.launcher);
  return {
    ...request,
    environment: { ...request.environment, BENTO_SHELL_HISTORY: path.join(launch.spoolDir, request.sessionName) },
    command: { kind: 'posix', script: `if [ -r ${launcher} ]; then . ${launcher}; fi; exec "\${SHELL:-/bin/sh}" -l` }
  };
}
