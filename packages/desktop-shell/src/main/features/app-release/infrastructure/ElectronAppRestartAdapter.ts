import { type AppRestartGateway } from '@bento/core-domain';

/** O que o `app.relaunch` do Electron aceita. */
export interface RelaunchOptions {
  readonly execPath?: string;
  readonly args?: string[];
}

export interface ElectronAppRestartDeps {
  readonly runningVersion: () => string;
  readonly pendingVersion: () => string | null;
  /** Troca o AppImage pelo baixado (síncrono). */
  readonly installPending: () => void;
  /** Encerra o que é do Bento (views, Theia, navegadores) sem matar as sessões tmux. */
  readonly shutdown: () => void;
  readonly relaunch: (options: RelaunchOptions) => void;
  readonly exit: (code: number) => void;
  readonly env: NodeJS.ProcessEnv;
  readonly argv: ReadonlyArray<string>;
  /** Caminho do AppImage novo quando a instalação mudou o nome do arquivo; null = o mesmo `APPIMAGE`. */
  readonly installedPath: () => string | null;
}

/**
 * No AppImage o `process.execPath` aponta para a montagem em /tmp, que some ao sair: o app novo abre
 * pelo arquivo do AppImage (o novo, se o nome mudou). Fora dele, o padrão do Electron.
 */
export function relaunchOptions(env: NodeJS.ProcessEnv, argv: ReadonlyArray<string>, installedPath: string | null): RelaunchOptions {
  const appImage = installedPath ?? env['APPIMAGE'];
  return appImage ? { execPath: appImage, args: argv.slice(1) } : {};
}

/**
 * "Reiniciar agora" (R75): instala a versão baixada, encerra sem matar o tmux (Claude e terminais
 * seguem vivos e as abas voltam) e abre de novo pelo arquivo novo.
 */
export class ElectronAppRestartAdapter implements AppRestartGateway {
  public constructor(private readonly deps: ElectronAppRestartDeps) {}

  public runningVersion(): string {
    return this.deps.runningVersion();
  }

  public pendingVersion(): string | null {
    return this.deps.pendingVersion();
  }

  public restart(): void {
    this.deps.installPending();
    this.deps.shutdown();
    this.deps.relaunch(relaunchOptions(this.deps.env, this.deps.argv, this.deps.installedPath()));
    this.deps.exit(0);
  }
}
