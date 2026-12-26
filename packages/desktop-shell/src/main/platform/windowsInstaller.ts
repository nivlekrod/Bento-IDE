import { execFile } from 'node:child_process';
import { type NodeRuntime } from '../shared/nodeRuntime';

/** Modo do instalador (`build/installer.nsh`) que abre e sai, sem instalar nada. */
const ONLY_OPEN = '--only-open';
/** Bem acima do pior caso visto (93 s). */
const LIMIT_MS = 4 * 60 * 1000;
const OPEN_AND_WAIT = `const { error, status } = require('node:child_process').spawnSync(process.argv[1], ['${ONLY_OPEN}'], { stdio: 'ignore', windowsHide: true });
process.stdout.write(error ? String(error.code) : status === 0 ? '' : 'saída ' + status);`;

/** Abre o instalador uma vez, noutro processo: o `spawn` prende quem chama enquanto o antivírus examina o arquivo. */
export const tryOnce =
  (node: NodeRuntime) =>
  (file: string): Promise<void> =>
    new Promise((resolve, reject) => {
      const options = { env: { ...process.env, ...node.env }, timeout: LIMIT_MS, windowsHide: true };
      execFile(node.command, ['-e', OPEN_AND_WAIT, file], options, (error, stdout) => {
        const reason = stdout || (error && (error.killed ? 'sem resposta' : error.message));
        return reason ? reject(new Error(reason)) : resolve();
      });
    });

/**
 * O antivírus do Windows segura por até 1 min e meio quem abre um programa que ele nunca viu, às vezes com
 * erro, e todo instalador novo é um desses. Aberto uma vez, o veredito fica guardado e a instalação começa na hora.
 */
export const installerCheck =
  (open: (file: string) => Promise<void>) =>
  async (file: string): Promise<void> => {
    try {
      await open(file).catch(() => open(file));
    } catch (error: unknown) {
      throw new Error(`o Windows não deixou abrir o instalador da versão nova (${(error as Error).message}). Tente de novo daqui a pouco.`);
    }
  };
