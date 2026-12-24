import { spawn } from 'node:child_process';
import { type Socket } from 'node:net';
import readline from 'node:readline';
import { type FileWriters } from '../shared/fileWriters';
import { WINDOWS_MODULES_ONLY } from '../shared/powerShell';
import { type Env, windowsPowerShell } from './windowsFolders';

/** Sem pergunta por esse tempo, o ajudante sai; a próxima abre outro. */
const IDLE_MS = 60_000;
const ANSWER_LIMIT_MS = 15_000;

/**
 * Ajudante que responde, uma linha por pergunta, quem segura cada arquivo. O Windows só conta isso
 * pelo Restart Manager, e abri-lo pelo PowerShell custa mais de 1 s: por isso ele fica aberto.
 */
const HELPER = `
${WINDOWS_MODULES_ONLY}
$OutputEncoding = [Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class BentoHolders {
  [StructLayout(LayoutKind.Sequential)] public struct Unique { public int Pid; public System.Runtime.InteropServices.ComTypes.FILETIME Start; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct Info { public Unique Process; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string App; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service; public int Type; public uint Status; public uint Session; [MarshalAs(UnmanagedType.Bool)] public bool Restartable; }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint h, int f, StringBuilder key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint h);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint h, uint n, string[] files, uint a, IntPtr b, uint c, IntPtr d);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint h, out uint need, ref uint n, [In, Out] Info[] list, ref uint reasons);
  public static int[] Of(string file) {
    uint h, need = 32, n, why = 0;
    if (RmStartSession(out h, 0, new StringBuilder(64)) != 0) return new int[0];
    try {
      RmRegisterResources(h, 1, new[] { file }, 0, IntPtr.Zero, 0, IntPtr.Zero);
      for (int tries = 0; tries < 5; tries++) {
        var list = new Info[need + 8]; n = (uint)list.Length;
        int code = RmGetList(h, out need, ref n, list, ref why);
        if (code == 0) { var pids = new int[n]; for (int i = 0; i < n; i++) pids[i] = list[i].Process.Pid; return pids; }
        if (code != 234) break;
      }
      return new int[0];
    } finally { RmEndSession(h); }
  }
}
'@
while ($null -ne ($question = [Console]::In.ReadLine())) {
  $holders = @{}; $all = @()
  foreach ($file in ($question | ConvertFrom-Json)) { $holders[$file] = [BentoHolders]::Of($file); $all += $holders[$file] }
  $answer = @{}
  if ($all.Count) {
    $some = if ($all.Count -le 30) { @{ Filter = ($all | ForEach-Object { "ProcessId=$_" }) -join ' OR ' } } else { @{} }
    $shells = @(Get-CimInstance Win32_Process @some | Where-Object { $_.CommandLine -and $_.Name -match '^(bash|sh|pwsh|powershell|cmd)\\.exe$' } | Sort-Object CreationDate)
    foreach ($file in $holders.Keys) {
      $first = $shells | Where-Object { $holders[$file] -contains $_.ProcessId } | Select-Object -First 1
      if ($first) { $answer[$file] = $first.CommandLine }
    }
  }
  [Console]::Out.WriteLine((ConvertTo-Json -Compress $answer))
}
`;

interface Helper {
  /** null: saiu ou travou. */
  ask(question: string): Promise<string | null>;
}

function openHelper(env: Env, gone: (answered: boolean) => void): Helper {
  const child = spawn(windowsPowerShell(env), ['-NoProfile', '-NonInteractive', '-Command', HELPER], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const waiting: Array<(answer: string | null) => void> = [];
  let answered = false;
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    answered = true;
    waiting.shift()?.(line);
  });
  child.stdin.on('error', () => undefined);
  let open = true;
  const close = (): void => {
    if (open) {
      open = false;
      gone(answered);
      waiting.splice(0).forEach((answer) => answer(null));
    }
  };
  child.once('error', close);
  child.once('exit', close);
  // Não segura o Bento aberto; com o Bento fechado, a entrada acaba e ele sai.
  child.unref();
  (child.stdin as Socket).unref();
  (child.stdout as Socket).unref();
  const idle = setTimeout(() => {
    close();
    child.stdin.end();
  }, IDLE_MS).unref();
  return {
    ask: (question) =>
      new Promise((resolve) => {
        idle.refresh();
        const limit = setTimeout(() => child.kill(), ANSWER_LIMIT_MS);
        waiting.push((answer) => {
          clearTimeout(limit);
          resolve(answer);
        });
        child.stdin.write(`${question}\n`);
      })
  };
}

export function createWindowsFileWriters(env: Env): FileWriters {
  let helper: Helper | null = null;
  // Máquina que barra o ajudante (política da empresa): não insiste a cada comando.
  let barred = false;
  return {
    shellsOf: async (files) => {
      if (files.length === 0 || barred) {
        return new Map();
      }
      helper ??= openHelper(env, (answered) => {
        helper = null;
        barred = !answered;
      });
      const answer = await helper.ask(JSON.stringify(files));
      return new Map(Object.entries(JSON.parse(answer ?? '{}') as Record<string, string>));
    }
  };
}
