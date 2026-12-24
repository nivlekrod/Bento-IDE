import { spawn, type SpawnOptions } from 'node:child_process';
import path from 'node:path';
import { type LoginTerminal } from '../shared/loginTerminal';
import { programCall } from '../shared/programCall';
import { type ProgramLookup } from '../shared/programLookup';
import { powerShellText } from '../shared/powerShell';
import { type Env, windowsPowerShell, windowsSystemProgram } from './windowsFolders';

export type OpenWindow = (command: string, args: ReadonlyArray<string>, options: SpawnOptions) => void;

const openWindow: OpenWindow = (command, args, options) => spawn(command, [...args], { ...options, stdio: 'ignore' }).unref();

const LINUX_TERMINALS = [
  { name: 'x-terminal-emulator', execFlag: '-e' },
  { name: 'ghostty', execFlag: '-e' },
  { name: 'cosmic-term', execFlag: '-e' },
  { name: 'gnome-terminal', execFlag: '--' },
  { name: 'kitty', execFlag: '-e' },
  { name: 'alacritty', execFlag: '-e' }
] as const;

const LOGIN_SHELL_SCRIPT = [
  'unset ANTHROPIC_API_KEY',
  'export CLAUDE_CONFIG_DIR="$1"',
  'echo "=== Bento IDE: Login OAuth Claude Code ==="',
  'echo "Perfil isolado: $CLAUDE_CONFIG_DIR"',
  'echo ""',
  '"$2" auth login || "$2"',
  'echo ""',
  'read -rp "Pressione Enter para fechar esta janela..."'
].join('\n');

function linuxLoginTerminal(programs: ProgramLookup, open: OpenWindow): LoginTerminal {
  return {
    open: async ({ configDir, claudeBin, env }) => {
      for (const { name, execFlag } of LINUX_TERMINALS) {
        const terminal = await programs.find(name);
        if (terminal) {
          open(terminal, [execFlag, 'bash', '-lc', LOGIN_SHELL_SCRIPT, '_', configDir, claudeBin], { env, detached: true });
          return path.basename(terminal);
        }
      }
      return null;
    },
    manualCommand: (configDir, claude) => `env -u ANTHROPIC_API_KEY CLAUDE_CONFIG_DIR="${configDir}" "${claude}" auth login`
  };
}

/** Texto fixo, sem aspas duplas nem `%`: o que varia chega pelo ambiente e o `cmd.exe` nunca o interpreta. */
export const LOGIN_POWERSHELL = [
  '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
  "Write-Host '=== Bento IDE: Login OAuth Claude Code ==='",
  "Write-Host ('Perfil isolado: ' + $env:CLAUDE_CONFIG_DIR)",
  '$script = @($env:BENTO_CLAUDE_SCRIPT | Where-Object { $_ })',
  '& $env:BENTO_CLAUDE_PROGRAM @script auth login',
  'if ($LASTEXITCODE -ne 0) { & $env:BENTO_CLAUDE_PROGRAM @script }',
  "Read-Host 'Pressione Enter para fechar esta janela'"
].join('; ');

/** `start` dá ao PowerShell uma janela própria, que continua aberta se o Bento fechar. */
function windowsLoginTerminal(systemEnv: Env, open: OpenWindow): LoginTerminal {
  const line = `"start "Bento IDE - login do Claude" "${windowsPowerShell(systemEnv)}" -NoLogo -NoProfile -Command "${LOGIN_POWERSHELL}""`;
  return {
    open: async ({ claudeBin, env }) => {
      const { program, args } = programCall(claudeBin, []);
      const claude = { BENTO_CLAUDE_PROGRAM: program, ...(args[0] ? { BENTO_CLAUDE_SCRIPT: args[0] } : {}) };
      open(windowsSystemProgram(systemEnv, 'cmd.exe'), ['/d', '/s', '/c', line], { env: { ...env, ...claude }, windowsHide: true, windowsVerbatimArguments: true });
      return 'PowerShell';
    },
    manualCommand: (configDir, claude) => `$env:ANTHROPIC_API_KEY=$null; $env:CLAUDE_CONFIG_DIR=${powerShellText(configDir)}; & ${powerShellText(claude)} auth login`
  };
}

export function createLoginTerminal(platform: NodeJS.Platform, env: Env, programs: ProgramLookup, open: OpenWindow = openWindow): LoginTerminal {
  return platform === 'win32' ? windowsLoginTerminal(env, open) : linuxLoginTerminal(programs, open);
}
