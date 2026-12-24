import { type EnsureTerminalSessionRequest } from '@bento/core-domain';
import { describe, expect, it } from 'vitest';
import { type SessionShells } from '../../../shared/sessionShells';
import { createWindowsSessionLaunch } from './windowsSessionLaunch';

const PWSH = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
const BASH = 'C:\\Program Files\\Git\\bin\\bash.exe';
const HOOK = "C:\\Users\\D'Ávila\\bento\\hook.ps1";

function launchOf(request: Partial<EnsureTerminalSessionRequest>, shells: SessionShells = { interactive: PWSH, bash: BASH }) {
  const launch = createWindowsSessionLaunch({
    shells: async () => shells,
    locate: async (name) => (name === 'node' ? 'C:\\node\\node.exe' : null),
    history: { launcher: HOOK, spoolDir: 'C:\\fila' }
  });
  return launch({ sessionName: 'bento_a', workingDirectory: 'C:\\proj', tabIndex: 1, portOffset: 0, ...request }, { Path: 'C:\\x' });
}

describe('sessão do Bento como programas do Windows', () => {
  it('terminal comum: só o PowerShell, com o hook lido como texto (a política de execução pode barrar .ps1) e a fila da aba', async () => {
    const { steps, env, cwd, keepOutputOnExit } = await launchOf({});
    expect(steps).toHaveLength(1);
    expect(steps[0]?.program).toBe(PWSH);
    expect(steps[0]?.args.slice(0, 3)).toEqual(['-NoLogo', '-NoExit', '-Command']);
    expect(steps[0]?.args[3]).toContain("ReadAllText('C:\\Users\\D''Ávila\\bento\\hook.ps1')");
    expect({ env, cwd, keepOutputOnExit }).toEqual({ env: { Path: 'C:\\x', BENTO_SHELL_HISTORY: 'C:\\fila\\bento_a' }, cwd: 'C:\\proj', keepOutputOnExit: false });
  });

  it('Claude: programa achado pelo nome, alternativa só se falhar, e no fim um shell sem o hook', async () => {
    const command = { kind: 'program', run: { program: 'node', args: ['cli.js', 'a "b"'] }, fallback: { run: { program: 'C:\\c.exe', args: [] }, notice: 'sumiu' } } as const;
    const { steps } = await launchOf({ sessionName: 'bento_a_claude', command });
    expect(steps.slice(0, 2)).toEqual([
      { program: 'C:\\node\\node.exe', args: ['cli.js', 'a "b"'] },
      { program: 'C:\\c.exe', args: [], afterFailure: true, notice: 'sumiu' }
    ]);
    expect(steps[2]?.args.join(' ')).not.toContain('hook.ps1');
  });

  it('espelho não abre programa nenhum; foto de terminal de comando também não', async () => {
    expect(await launchOf({ keepOutputOnExit: true, command: { kind: 'follow', file: 'C:\\e.log' } })).toMatchObject({ steps: [], follow: 'C:\\e.log', keepOutputOnExit: true });
    expect(await launchOf({ keepOutputOnExit: true, replayFile: 'C:\\foto.txt' })).toMatchObject({ steps: [], replayFile: 'C:\\foto.txt' });
  });

  it('rodar de novo: o comando do Claude no bash do Git, o digitado no shell da pessoa; sem o bash, o PowerShell tenta', async () => {
    const rerun = (typedIn: 'claude' | 'terminal', shells?: SessionShells) => launchOf({ command: { kind: 'rerun', cwd: 'C:\\proj', command: 'npm test && echo "ok"', typedIn } }, shells);
    expect((await rerun('claude')).steps).toEqual([{ program: BASH, args: ['-c', 'npm test && echo "ok"'] }]);
    expect((await rerun('terminal')).steps[0]?.program).toBe(PWSH);
    expect((await rerun('claude', { interactive: PWSH, bash: null })).steps[0]?.program).toBe(PWSH);
    expect((await rerun('terminal', { interactive: BASH, bash: BASH })).steps).toEqual([{ program: BASH, args: ['-c', 'npm test && echo "ok"'] }]);
  });

  it('outro shell escolhido em BENTO_SHELL abre sem o hook', async () => {
    expect((await launchOf({}, { interactive: BASH, bash: BASH })).steps).toEqual([{ program: BASH, args: ['--login', '-i'] }]);
    expect((await launchOf({}, { interactive: 'C:\\nu.exe', bash: null })).steps).toEqual([{ program: 'C:\\nu.exe', args: [] }]);
  });
});
