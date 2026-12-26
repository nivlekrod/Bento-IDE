import { spawn } from 'node:child_process';

/** O que o outro programa barra enquanto está com o arquivo aberto: só trocar e apagar, ou também ler. */
const SHARES = { change: 'Read', everything: 'None' } as const;

/**
 * Outro programa do Windows com o arquivo aberto (antivírus, indexador, editor): solta depois de `ms`.
 * Devolve quando ele já está preso; `release` solta antes da hora.
 */
export async function holdFile(file: string, ms: number, blocks: keyof typeof SHARES = 'change'): Promise<{ readonly release: () => Promise<void> }> {
  // `Start-Sleep` carrega um módulo antes de dormir: com a máquina cheia, soltaria tarde demais.
  const script = `$f = [IO.File]::Open($env:HELD, 'Open', 'Read', '${SHARES[blocks]}'); 'preso'; [Threading.Thread]::Sleep(${ms}); $f.Close()`;
  const holder = spawn('powershell.exe', ['-NoProfile', '-Command', script], { env: { ...process.env, HELD: file }, windowsHide: true });
  const exited = new Promise<void>((resolve) => holder.once('exit', () => resolve()));
  await Promise.race([new Promise((resolve) => holder.stdout.once('data', resolve)), exited]);
  return {
    release: () => {
      holder.kill();
      return exited;
    }
  };
}

/** Programa que está rodando dentro de `folder` e sai sozinho depois de `ms`. */
export async function runInside(folder: string, ms: number): Promise<{ readonly release: () => Promise<void> }> {
  const program = spawn(process.execPath, ['-e', `console.log('dentro');setTimeout(()=>{},${ms})`], { cwd: folder, windowsHide: true });
  const exited = new Promise<void>((resolve) => program.once('exit', () => resolve()));
  await new Promise((resolve) => program.stdout.once('data', resolve));
  return {
    release: () => {
      program.kill();
      return exited;
    }
  };
}
