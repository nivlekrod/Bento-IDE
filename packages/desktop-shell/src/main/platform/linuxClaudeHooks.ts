import fs from 'node:fs/promises';
import path from 'node:path';
import { type ClaudeHook, type ClaudeHooks } from '../shared/claudeHooks';
import { singleQuote } from '../shared/posixShell';

const CLAIMS_FILE = 'bash-claims-hook.sh';

/**
 * Grava a pasta atual e os caminhos citados no comando (no máximo 64), nunca o comando. Relativo vira
 * absoluto pela pasta atual. Só caminho que existe (ou cuja pasta existe, para arquivo apagado), e
 * nada com `://` ou `@`: URL com senha e token não entram.
 */
const CLAIMS_SCRIPT = `umask 077
log="$1"
json=$(cat)
field() { printf '%s' "$json" | grep -o -E "\\"$1\\" *: *\\"([^\\"\\\\\\\\]|\\\\\\\\.)*\\"" | head -n 1 | sed -E 's/^[^:]*: *"//; s/"$//'; }
cwd=$(field cwd)
[ -n "$cwd" ] || exit 0
now=$(date +%s%3N)
{
  printf '%s\\t%s\\n' "$now" "$cwd"
  field command | sed -E 's/\\\\[nt]/ /g; s/\\\\"/ /g' | tr -s ' \\t;|&<>()=\`"'"'"'' '\\n' | grep '/' | grep -v -E '://|@' | head -n 64 |
    while IFS= read -r p; do
      case "$p" in /*) ;; *) p="$cwd/$p" ;; esac
      { [ -e "$p" ] || [ -d "$(dirname -- "$p")" ]; } && printf '%s\\t%s\\n' "$now" "$p"
    done
} >> "$log"
exit 0
`;

const hook = (command: string): ClaudeHook => ({ type: 'command', command, timeout: 5 });

/** Tira só o caminho do arquivo do JSON que chega na entrada padrão. */
const TOUCHED_FILE = `grep -o -E '"(file_path|notebook_path)" *: *"[^"]*"' | head -n 1 | sed -E 's/^[^:]*: *"//; s/"$//'`;

export const linuxClaudeHooks: ClaudeHooks = {
  shellTools: 'Bash',
  notify: (url, headerFile) =>
    hook(`curl -s -m 2 -o /dev/null -H @${singleQuote(headerFile)} -H 'Content-Type: application/json' --data-binary @- ${singleQuote(url)} >/dev/null 2>&1; exit 0`),
  recordTouch: (logPath) =>
    hook(['umask 077', `p=$(${TOUCHED_FILE})`, `[ -n "$p" ] && printf '%s\\t%s\\n' "$(date +%s%3N)" "$p" >> ${singleQuote(logPath)}`, 'exit 0'].join('; ')),
  recordClaims: async (logPath) => {
    const file = path.join(path.dirname(logPath), CLAIMS_FILE);
    await fs.writeFile(file, CLAIMS_SCRIPT, { mode: 0o700 });
    return hook(`sh ${singleQuote(file)} ${singleQuote(logPath)}`);
  }
};
