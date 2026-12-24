import fs from 'node:fs';
import path from 'node:path';
import { singleQuote } from '../../../shared/posixShell';
import { POWERSHELL_HISTORY_HOOK } from './powerShellHistoryHook';

/**
 * Hooks do terminal comum da aba (R71): gravam comando, pasta e código de saída num arquivo da aba
 * (`$BENTO_SHELL_HISTORY.<pid do shell>`, 0600 em pasta 0700 ao lado do socket do tmux). Nunca mudam
 * o comando, nunca respondem nada e nunca editam os arquivos da pessoa: o fish carrega o hook com
 * `-C` depois da config dele, o bash com `--rcfile` (que lê os mesmos arquivos de um login).
 * Registro: 5 campos terminados em NUL — `S id início pasta comando` e `E id código duração ''`.
 */
const FISH_HISTORY_HOOK = `# Bento: grava cada comando do terminal comum da aba (R71). Só escreve no arquivo da aba, nunca muda o comando.
if status is-interactive; and set -q BENTO_SHELL_HISTORY[1]
    function __bento_write
        set -l mask (umask)
        umask 077
        printf '%s\\0' $argv >>$BENTO_SHELL_HISTORY.$fish_pid 2>/dev/null
        umask $mask
    end
    function __bento_cmd_start --on-event fish_preexec
        set -e __bento_cmd_id
        # Espaço no começo: comando privado (o fish também não guarda no histórico).
        string match -qr '^\\s' -- "$argv[1]"; and return
        set -l line (string trim -- "$argv[1]" | string collect)
        test -n "$line"; or return
        read -l id </proc/sys/kernel/random/uuid; or return
        set -g __bento_cmd_id $id
        __bento_write S $id '' $PWD $line
    end
    function __bento_cmd_end --on-event fish_postexec
        set -l code $status
        set -q __bento_cmd_id[1]; or return
        __bento_write E $__bento_cmd_id $code "$CMD_DURATION" ''
        set -e __bento_cmd_id
    end
end
`;

/** Bash: lê /etc/profile e o primeiro de ~/.bash_profile, ~/.bash_login, ~/.profile (como um login). */
const BASH_HISTORY_HOOK = `# Bento: abre o bash como um shell de login (mesmos arquivos) e grava cada comando do terminal
# comum da aba (R71). Só escreve no arquivo da aba, nunca muda o comando.
if [ -f /etc/profile ]; then . /etc/profile; fi
for __bento_rc in ~/.bash_profile ~/.bash_login ~/.profile; do
  if [ -f "$__bento_rc" ]; then . "$__bento_rc"; break; fi
done
unset __bento_rc
if [ -n "\${BENTO_SHELL_HISTORY-}" ] && [ -z "$(trap -p DEBUG)" ] && [ -r /proc/sys/kernel/random/uuid ]; then
  __bento_armed=0
  __bento_id=
  __bento_hnum=
  __bento_write() { (umask 077; printf '%s\\0' "$@" >>"$BENTO_SHELL_HISTORY.$$") 2>/dev/null; }
  __bento_start() {
    [ "$__bento_armed" = 1 ] || return 0
    [ -n "\${COMP_LINE-}" ] && return 0
    [[ "$BASH_COMMAND" == __bento_end* ]] && return 0
    __bento_armed=0
    local entry num line
    entry="$(HISTTIMEFORMAT= builtin history 1)"
    entry="\${entry#"\${entry%%[![:space:]]*}"}"
    num="\${entry%%[!0-9]*}"
    line="\${entry#"$num"}"; line="\${line#[* ]}"; line="\${line# }"
    # Fora do histórico (espaço no começo com ignorespace): não grava. Repetido (ignoredups) grava.
    if [ "$num" = "$__bento_hnum" ] && [[ "$line" != "$BASH_COMMAND"* ]]; then return 0; fi
    __bento_hnum="$num"
    [ -n "$line" ] || return 0
    read -r __bento_id </proc/sys/kernel/random/uuid || return 0
    local t="\${EPOCHREALTIME-}"; t="\${t/[.,]/}"
    __bento_t0=''; [ "\${#t}" -gt 3 ] && __bento_t0="\${t:0:\${#t}-3}"
    __bento_write S "$__bento_id" "$__bento_t0" "$PWD" "$line"
  }
  __bento_end() {
    local code=$?
    if [ -n "$__bento_id" ]; then
      local t="\${EPOCHREALTIME-}" dur=''; t="\${t/[.,]/}"
      [ "\${#t}" -gt 3 ] && [ -n "$__bento_t0" ] && dur=$((\${t:0:\${#t}-3} - __bento_t0))
      __bento_write E "$__bento_id" "$code" "$dur" ''
      __bento_id=
    fi
    return $code
  }
  __bento_arm() { local code=$?; __bento_armed=1; return $code; }
  if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]]; then
    PROMPT_COMMAND=(__bento_end "\${PROMPT_COMMAND[@]}" __bento_arm)
  else
    __bento_pc="\${PROMPT_COMMAND-}"
    while [[ "$__bento_pc" == *[\\;[:space:]] ]]; do __bento_pc="\${__bento_pc%?}"; done
    PROMPT_COMMAND="__bento_end\${__bento_pc:+; $__bento_pc}; __bento_arm"
    unset __bento_pc
  fi
  trap '__bento_start' DEBUG
fi
`;

export interface ShellHistoryPaths {
  /** Pasta 0700 dos hooks e da fila. */
  readonly directory: string;
  /** O que a sessão nova carrega: no POSIX, o roteiro que abre o shell da pessoa com o hook; no PowerShell, o hook. */
  readonly launcher: string;
  /** Fila: um arquivo por shell (`<sessão>.<pid>`), lido e apagado pelo Bento. */
  readonly spoolDir: string;
  /** Conteúdo de cada arquivo da pasta. */
  readonly files: Readonly<Record<string, string>>;
}

function pathsWith(runtimeDir: string, launcher: string, filesOf: (directory: string) => ShellHistoryPaths['files']): ShellHistoryPaths {
  const directory = path.join(runtimeDir, 'shell-history');
  return { directory, launcher: path.join(directory, launcher), spoolDir: path.join(directory, 'spool'), files: filesOf(directory) };
}

export function shellHistoryPaths(runtimeDir: string): ShellHistoryPaths {
  return pathsWith(runtimeDir, 'launch.sh', (directory) => ({
    'hook.fish': FISH_HISTORY_HOOK,
    'hook.bash': BASH_HISTORY_HOOK,
    'launch.sh': shellLaunchScript(directory)
  }));
}

export function powerShellHistoryPaths(runtimeDir: string): ShellHistoryPaths {
  return pathsWith(runtimeDir, 'hook.ps1', () => ({ 'hook.ps1': POWERSHELL_HISTORY_HOOK }));
}

/**
 * Abre o shell que o tmux abriria (`default-shell`, senão `$SHELL`): fish e bash com o hook; outro
 * shell (zsh...) abre como sempre, sem gravação (R55).
 */
function shellLaunchScript(directory: string): string {
  const fishHook = singleQuote(path.join(directory, 'hook.fish'));
  const bashHook = singleQuote(path.join(directory, 'hook.bash'));
  return [
    'shell=$(tmux show-options -gv default-shell 2>/dev/null)',
    '[ -x "$shell" ] || shell="${SHELL:-/bin/sh}"',
    'case "${shell##*/}" in',
    `  fish) exec "$shell" -l -C ${singleQuote(`source ${fishHook}`)} ;;`,
    `  bash) exec "$shell" --rcfile ${bashHook} -i ;;`,
    'esac',
    'exec "$shell" -l',
    ''
  ].join('\n');
}

/**
 * Grava hooks e roteiro (síncrono, antes da restauração depois de reiniciar abrir terminais). Sem
 * isso o terminal abre o shell normal, só sem gravação.
 */
export function installShellHistoryHooks(paths: ShellHistoryPaths): boolean {
  try {
    fs.mkdirSync(paths.spoolDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(paths.directory, 0o700);
    fs.chmodSync(paths.spoolDir, 0o700);
    for (const [name, content] of Object.entries(paths.files)) {
      fs.writeFileSync(path.join(paths.directory, name), content, { mode: 0o600 });
    }
    return true;
  } catch {
    return false;
  }
}
