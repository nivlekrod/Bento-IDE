/**
 * Hook do terminal comum no Windows (R71), para o PowerShell 7 e o 5.1. Mesma fila e mesmos registros
 * dos hooks do fish e do bash (`ShellHistoryHooks.ts`). Entra depois do perfil da pessoa, que nunca é
 * editado, e embrulha a leitura da linha e o `prompt` que ela já tem; sem o PSReadLine, só não grava.
 */
export const POWERSHELL_HISTORY_HOOK = `# Bento: grava cada comando do terminal comum da aba (R71). Só escreve no arquivo da aba, nunca muda o comando.
$OutputEncoding = [Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
if ($env:BENTO_SHELL_HISTORY -and (Test-Path Function:\\PSConsoleHostReadLine)) {
  $global:__bento = @{ File = "$env:BENTO_SHELL_HISTORY.$PID"; Read = $function:PSConsoleHostReadLine; Prompt = $function:prompt; Id = $null }

  function global:__bento_write([string[]]$Fields) {
    # O Bento pode estar pegando o arquivo neste instante.
    foreach ($wait in 5, 10, 20, 40, 80, 0) {
      try {
        [IO.File]::AppendAllText($global:__bento.File, (($Fields -join "\`0") + "\`0"), [System.Text.UTF8Encoding]::new($false))
        return
      } catch {
        $global:Error.RemoveAt(0)
        Start-Sleep -Milliseconds $wait
      }
    }
  }

  function global:PSConsoleHostReadLine {
    $line = & $global:__bento.Read
    Set-StrictMode -Off
    # Espaço no começo: comando privado.
    if ($line -and -not [char]::IsWhiteSpace($line[0])) {
      $now = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
      $global:__bento.Id = [guid]::NewGuid().ToString()
      $global:__bento.Line = $line
      $global:__bento.Start = $now
      $global:__bento.LastError = if ($global:Error.Count) { $global:Error[0] }
      __bento_write 'S', $global:__bento.Id, "$now", (Get-Location -PSProvider FileSystem).ProviderPath, $line
    }
    $line
  }

  function global:prompt {
    $ok = $?
    Set-StrictMode -Off
    if ($global:__bento.Id) {
      $code = 0
      $entry = Get-History -Count 1 -ErrorAction Ignore
      if ($entry -and $entry.CommandLine -ceq $global:__bento.Line -and "$($entry.ExecutionStatus)" -eq 'Stopped') {
        $code = 130
      } elseif (-not $ok) {
        # Erro novo é do próprio PowerShell; sem ele, quem falhou foi o programa, e o código é o dele.
        $newError = $global:Error.Count -and -not [object]::ReferenceEquals($global:Error[0], $global:__bento.LastError)
        $code = if (-not $newError -and $global:LASTEXITCODE) { [uint32]('0x{0:x8}' -f $global:LASTEXITCODE) } else { 1 }
        if ($code -eq 3221225786) { $code = 130 }
      }
      __bento_write 'E', $global:__bento.Id, "$code", "$([DateTimeOffset]::Now.ToUnixTimeMilliseconds() - $global:__bento.Start)", ''
      $global:__bento.Id = $null
    }
    # O prompt da pessoa vê o mesmo \`$?\` que veria sem o Bento.
    if (-not $ok) { Write-Error 'bento' -ErrorAction Ignore }
    & $global:__bento.Prompt
  }
}
`;
