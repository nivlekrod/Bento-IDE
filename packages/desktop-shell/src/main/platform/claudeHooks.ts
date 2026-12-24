import { type ClaudeHook, type ClaudeHooks } from '../shared/claudeHooks';
import { linuxClaudeHooks } from './linuxClaudeHooks';
import { powerShellText, WINDOWS_MODULES_ONLY } from '../shared/powerShell';
import { type Env, windowsPowerShell, windowsSystemProgram } from './windowsFolders';

/**
 * Roteiros sem aspas duplas (`\x22`) nem acento: passam por qualquer jeito de montar a linha de comando.
 * O `catch` vazio e o `exit 0` valem para tudo: hook que falha apareceria na conversa.
 */
const READ_EVENT = String.raw`
$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
$json = [IO.StreamReader]::new([Console]::OpenStandardInput(), $utf8).ReadToEnd()
function Field($name) {
  $found = [regex]::Match($json, '\x22(?:' + $name + ')\x22\s*:\s*\x22([^\x22\\]*(?:\\.[^\x22\\]*)*)\x22')
  if ($found.Success) { [regex]::Unescape($found.Groups[1].Value) }
}`;

/** Outro hook pode estar gravando o mesmo registro: espera um pouco mais a cada tentativa. */
const APPEND_PATHS = String.raw`
$now = [string][DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$text = -join @($paths | Where-Object { $_ } | ForEach-Object { $now + [char]9 + $_ + [char]10 })
for ($i = 0; $text -and $i -lt 8; $i++) {
  try { [IO.File]::AppendAllText($log, $text, $utf8); break } catch { Start-Sleep -Milliseconds (10 * [Math]::Pow(2, $i)) }
}`;

const TOUCHED = `$paths = @(Field 'file_path|notebook_path')`;

/**
 * Caminhos citados no comando (no máximo 64), com as regras do hook do Linux e as do Windows: `/c/x` do
 * Git Bash vira `C:\x`; `/T` (opção), `\d` (regex) e `\\servidor` (abriria conexão de rede) ficam de fora.
 * Trecho entre aspas vale inteiro se for caminho; senão, em pedaços (`bash -c 'cd ../x'`).
 */
const CLAIMED = String.raw`
$cwd = Field 'cwd'
$left = 64
function PathIn($token) {
  if ($script:left -le 0 -or $token -notmatch '[\\/]' -or $token -match '://|@|^\s*[\\/]{2}') { return }
  if ($token -match '^/([A-Za-z])(/.*)$') { $token = $matches[1].ToUpper() + ':' + $matches[2] } elseif ($token -match '^[\\/]') { return }
  $script:left--
  try { $full = [IO.Path]::GetFullPath([IO.Path]::Combine($cwd, $token)) } catch { return }
  if ([IO.File]::Exists($full) -or [IO.Directory]::Exists($full) -or [IO.Directory]::Exists([IO.Path]::GetDirectoryName($full))) { $full }
}
$paths = @(if ($cwd) {
  $cwd
  foreach ($part in [regex]::Matches((Field 'command'), '\x22[^\x22]*\x22|\x27[^\x27]*\x27|[^\x22\x27]+')) {
    $text = $part.Value.Trim([char]34, [char]39)
    $whole = if ($text -ne $part.Value) { PathIn $text }
    if ($whole) { $whole } else { $text -split '[\s;|&<>()=,\x60]+' | ForEach-Object { PathIn $_ } }
  }
})`;

/** Sem shell no meio: o Claude abre direto o `curl.exe` e o PowerShell do próprio Windows. */
function windowsClaudeHooks(env: Env): ClaudeHooks {
  /** O PowerShell leva cerca de 0,2 s para abrir: `async` para o Claude não esperar. */
  const record = (logPath: string, findPaths: string): ClaudeHook => ({
    type: 'command',
    command: windowsPowerShell(env),
    args: ['-NoProfile', '-NonInteractive', '-Command', `try { ${WINDOWS_MODULES_ONLY}${READ_EVENT}\n${findPaths}\n$log = ${powerShellText(logPath)}${APPEND_PATHS}\n} catch { }\nexit 0`],
    timeout: 5,
    async: true
  });
  return {
    shellTools: 'Bash|PowerShell',
    notify: (url, headerFile) => ({
      type: 'command',
      command: windowsSystemProgram(env, 'curl.exe'),
      // A segunda leitura (arquivo que todo Windows tem) dá o código de saída: 0 mesmo com o Bento fechado.
      args: [
        ...['-s', '-m', '2', '-o', 'NUL', '-H', `@${headerFile}`, '-H', 'Content-Type: application/json', '--data-binary', '@-', url],
        ...['--next', '-s', '-o', 'NUL', 'file:///C:/Windows/win.ini']
      ],
      timeout: 5
    }),
    recordTouch: (logPath) => record(logPath, TOUCHED),
    recordClaims: async (logPath) => record(logPath, CLAIMED)
  };
}

export function createClaudeHooks(platform: NodeJS.Platform, env: Env): ClaudeHooks {
  return platform === 'win32' ? windowsClaudeHooks(env) : linuxClaudeHooks;
}
