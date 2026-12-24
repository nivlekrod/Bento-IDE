import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const CACHE = path.resolve(__dirname, '../../node_modules/.cache/bento-test');

/** O Windows só abre `.exe` sem shell: este chama o `<mesmo nome>.cjs` ao lado, com os argumentos como vieram. */
const LAUNCHER = `
using System; using System.Diagnostics; using System.IO;
class Launcher {
  static int Main() {
    string line = Environment.CommandLine;
    int end = line.StartsWith("\\"") ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');
    string script = Path.ChangeExtension(Process.GetCurrentProcess().MainModule.FileName, ".cjs");
    ProcessStartInfo info = new ProcessStartInfo(@"${process.execPath}", "\\"" + script + "\\" " + (end > 0 ? line.Substring(end) : ""));
    info.UseShellExecute = false;
    using (Process child = Process.Start(info)) { child.WaitForExit(); return child.ExitCode; }
  }
}`;

function launcher(): string {
  const file = path.join(CACHE, `launcher-${crypto.createHash('sha256').update(LAUNCHER).digest('hex').slice(0, 12)}.exe`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(CACHE, { recursive: true });
    const fresh = `${file}.${process.pid}`;
    fs.writeFileSync(`${fresh}.cs`, LAUNCHER);
    const compiler = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    execFileSync(compiler, ['/nologo', `/out:${fresh}`, `${fresh}.cs`], { windowsHide: true, stdio: 'pipe' });
    fs.unlinkSync(`${fresh}.cs`);
    try {
      fs.renameSync(fresh, file);
    } catch (error: unknown) {
      // Outro teste terminou antes, e o dele já está em uso: serve igual.
      if (!fs.existsSync(file)) {
        throw error;
      }
      fs.unlinkSync(fresh);
    }
  }
  return file;
}

/** Programa falso que roda `script` (Node; `args` são os argumentos, `print` escreve na saída). Devolve o executável. */
export function fakeProgram(file: string, script: string): string {
  const source = `const fs = require('node:fs');\nconst args = process.argv.slice(2);\nconst print = (text) => fs.writeSync(1, text + '\\n');\n${script}\n`;
  if (process.platform !== 'win32') {
    fs.writeFileSync(file, `#!${process.execPath}\n${source}`, { mode: 0o755 });
    return file;
  }
  fs.writeFileSync(`${file}.cjs`, source);
  fs.copyFileSync(launcher(), `${file}.exe`);
  return `${file}.exe`;
}
