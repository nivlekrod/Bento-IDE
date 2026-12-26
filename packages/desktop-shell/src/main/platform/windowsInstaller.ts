import { execFile } from 'node:child_process';
import { type NodeRuntime } from '../shared/nodeRuntime';

/** Modo do instalador (`build/installer.nsh`) que abre e sai, sem instalar nada. */
const ONLY_OPEN = '--only-open';
/** Bem acima do pior caso visto (93 s). */
const LIMIT_MS = 4 * 60 * 1000;
const OPEN_AND_WAIT = `const { error, status } = require('node:child_process').spawnSync(process.argv[1], ['${ONLY_OPEN}'], { stdio: 'ignore', windowsHide: true });
process.stdout.write(error ? String(error.code) : status === 0 ? '' : 'saída ' + status);`;

/**
 * Todo instalador novo é um programa sem assinatura que o antivírus nunca viu: ele segura a primeira abertura
 * (até 1 min e meio com o Norton) e pode recusá-la. Abre uma vez para saber, sem instalar nada, e noutro
 * processo, porque o `spawn` prende quem chama durante o exame. Aprovado, a instalação começa na hora.
 */
export const installerCheck =
  (node: NodeRuntime) =>
  (file: string): Promise<void> =>
    new Promise((resolve, reject) => {
      const options = { env: { ...process.env, ...node.env }, timeout: LIMIT_MS, windowsHide: true };
      execFile(node.command, ['-e', OPEN_AND_WAIT, file], options, (error, stdout) => {
        const reason = stdout || (error && (error.killed ? 'sem resposta' : error.message));
        return reason
          ? reject(new Error(`o instalador da versão nova não abriu (${reason}); pode ser o antivírus. Clique de novo para abrir a página de download.`))
          : resolve();
      });
    });
