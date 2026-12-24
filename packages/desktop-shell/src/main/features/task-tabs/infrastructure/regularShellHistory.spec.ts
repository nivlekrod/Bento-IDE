import { describe, expect, it } from 'vitest';
import { linuxOnly } from '@bento/test-support';
import { withShellHistory } from './regularShellHistory';

const LAUNCH = { launcher: "/run/bento/shell-history/launch.sh", spoolDir: '/run/bento/shell-history/spool' };
const BASE = { sessionName: 'bento_api_1_ab12', workingDirectory: '/proj', tabIndex: 1, portOffset: 0 };

describe('withShellHistory', () => {
  linuxOnly('roteiro que o tmux carrega; no Windows o hook entra por windowsSessionLaunch').it('terminal comum abre pelo roteiro do hook, com o arquivo da aba; sem roteiro cai no shell de login', () => {
    const prepared = withShellHistory({ ...BASE, environment: { VIRTUAL_ENV: '/proj/.venv' } }, LAUNCH);
    expect(prepared.environment).toEqual({ VIRTUAL_ENV: '/proj/.venv', BENTO_SHELL_HISTORY: '/run/bento/shell-history/spool/bento_api_1_ab12' });
    expect(prepared.command).toEqual({ kind: 'posix', script: `if [ -r '${LAUNCH.launcher}' ]; then . '${LAUNCH.launcher}'; fi; exec "\${SHELL:-/bin/sh}" -l` });
  });

  it('Claude, terminais de comando, sessão com comando ou só com a tela ficam como estão', () => {
    for (const request of [
      { ...BASE, sessionName: 'bento_api_1_ab12_claude' },
      { ...BASE, sessionName: 'bento_api_1_ab12_cmd3' },
      { ...BASE, command: { kind: 'posix' as const, script: 'npm test' } },
      { ...BASE, keepOutputOnExit: true }
    ]) {
      expect(withShellHistory(request, LAUNCH)).toBe(request);
    }
    expect(withShellHistory(BASE, undefined)).toBe(BASE);
  });
});
