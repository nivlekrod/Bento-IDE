import path from 'node:path';

/** Como rodar um script Node num processo filho: binário e variáveis extras do ambiente. */
export interface NodeRuntime {
  readonly command: string;
  readonly env: Readonly<Record<string, string>>;
}

export type ProcessLike = Pick<NodeJS.Process, 'env' | 'versions' | 'execPath'> & { readonly defaultApp?: boolean };

/** Rodando do executável empacotado (AppImage), e não de `electron .` nem do Node puro. */
export function isPackagedApp(proc: ProcessLike = process): boolean {
  return Boolean(proc.versions.electron) && proc.defaultApp !== true;
}

/**
 * No executável não há garantia de `node` na máquina: o próprio Electron vira Node com
 * `ELECTRON_RUN_AS_NODE`. Em dev segue o `node` do PATH; `BENTO_NODE_BINARY` sobrescreve.
 */
export function resolveNodeRuntime(proc: ProcessLike = process): NodeRuntime {
  const override = proc.env['BENTO_NODE_BINARY']?.trim();
  if (override) {
    return { command: override, env: {} };
  }
  if (isPackagedApp(proc)) {
    return { command: proc.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } };
  }
  return { command: 'node', env: {} };
}

/** Arquivo de pacote que vai fora do `app.asar` (asarUnpack): outro processo lê do disco. */
export function toUnpackedPath(file: string): string {
  const packed = `${path.sep}app.asar${path.sep}`;
  return file.replace(packed, `${path.sep}app.asar.unpacked${path.sep}`);
}

/** Como rodar um arquivo do pacote num processo que segue vivo quando o Bento fecha ou se atualiza. */
export type OutlivingLaunch = (file: string) => Promise<NodeRuntime & { readonly file: string }>;

/** Roda de onde está: em dev, e no AppImage, que segue montado enquanto alguém o usa. */
export const launchInPlace =
  (proc: ProcessLike = process): OutlivingLaunch =>
  async (file) => ({ ...resolveNodeRuntime(proc), file: toUnpackedPath(file) });
