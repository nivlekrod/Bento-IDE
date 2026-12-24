import path from 'node:path';
import { type EnsureTerminalSessionRequest, type ProgramCall, type SessionCommand } from '@bento/core-domain';
import { powerShellText } from '../../../shared/powerShell';
import { type SessionShells } from '../../../shared/sessionShells';
import { type SessionLaunch, type SessionStep } from './sessionProtocol';

export interface WindowsSessionLaunchDeps {
  readonly shells: () => Promise<SessionShells>;
  /** Caminho de um programa dito só pelo nome. */
  readonly locate: (name: string) => Promise<string | null>;
  /** Hook que grava os comandos do terminal comum da aba (R71) e a fila deles. */
  readonly history: { readonly launcher: string; readonly spoolDir: string };
}

const UTF8 = '$OutputEncoding = [Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)';
const NOT_REGULAR = /_(claude|cmd\d+)$/;
const isPowerShell = (program: string): boolean => /^(pwsh|powershell)(\.exe)?$/i.test(path.win32.basename(program));

/** O shell que fica aberto. O perfil da pessoa carrega como sempre; o hook entra depois dele. */
function interactiveShell(program: string, hook: string | null): ProgramCall {
  if (!isPowerShell(program)) {
    return { program, args: /^bash(\.exe)?$/i.test(path.win32.basename(program)) ? ['--login', '-i'] : [] };
  }
  // Texto lido e não arquivo executado: a política de execução da máquina pode barrar `.ps1`.
  const load = hook ? `if ($ExecutionContext.SessionState.LanguageMode -eq 'FullLanguage' -and (Test-Path -LiteralPath ${powerShellText(hook)})) { . ([scriptblock]::Create([IO.File]::ReadAllText(${powerShellText(hook)}))) }` : UTF8;
  return { program, args: ['-NoLogo', '-NoExit', '-Command', load] };
}

/** Comando de texto no shell em que ele foi escrito; sem o bash, o PowerShell tenta. */
function textCommand({ command, typedIn }: Extract<SessionCommand, { kind: 'rerun' }>, { bash, interactive }: SessionShells): ProgramCall {
  if (typedIn === 'claude' && bash) {
    return { program: bash, args: ['-c', command] };
  }
  if (!isPowerShell(interactive)) {
    return { program: interactive, args: ['-c', command] };
  }
  const code = 'if ($?) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }';
  return { program: interactive, args: ['-NoLogo', '-Command', `${UTF8}\n${command}\n${code}`] };
}

type Steps = Pick<SessionLaunch, 'steps' | 'follow' | 'intro' | 'outro'>;

/** Traduz o pedido do Bento para programas do Windows, sem shell no meio. */
export function createWindowsSessionLaunch(deps: WindowsSessionLaunchDeps) {
  const located = async ({ program, args }: ProgramCall): Promise<ProgramCall> => ({
    program: path.win32.isAbsolute(program) ? program : ((await deps.locate(program)) ?? program),
    args
  });

  const stepsOf = async ({ command, keepOutputOnExit, sessionName }: EnsureTerminalSessionRequest, shells: SessionShells): Promise<Steps> => {
    if (command?.kind === 'follow') {
      return { steps: [], follow: command.file };
    }
    if (command?.kind === 'rerun') {
      return {
        steps: [textCommand(command, shells)],
        intro: `\x1b[2m${command.cwd}\x1b[0m\n\x1b[1;35m❯\x1b[0m ${command.command}\n\n`,
        outro: '\n\x1b[2m● fim (código {code})\x1b[0m\n'
      };
    }
    const shell = interactiveShell(shells.interactive, NOT_REGULAR.test(sessionName) ? null : deps.history.launcher);
    if (!command) {
      return { steps: keepOutputOnExit ? [] : [shell] };
    }
    const steps: SessionStep[] = [await located(command.run)];
    if (command.fallback) {
      const { run, notice } = command.fallback;
      steps.push({ ...(await located(run)), afterFailure: true, ...(notice === null ? {} : { notice }) });
    }
    return { steps: [...steps, shell] };
  };

  return async (request: EnsureTerminalSessionRequest, env: Readonly<Record<string, string>>): Promise<SessionLaunch> => ({
    name: request.sessionName,
    cwd: request.workingDirectory,
    env: { ...env, BENTO_SHELL_HISTORY: path.win32.join(deps.history.spoolDir, request.sessionName) },
    keepOutputOnExit: request.keepOutputOnExit === true,
    ...(request.replayFile ? { replayFile: request.replayFile } : {}),
    ...(await stepsOf(request, await deps.shells()))
  });
}
