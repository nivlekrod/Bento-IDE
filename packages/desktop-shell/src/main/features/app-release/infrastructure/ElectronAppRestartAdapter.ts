import { type AppRestartGateway } from '@bento/core-domain';

/** O que o `app.relaunch` do Electron aceita. */
export interface RelaunchOptions {
  readonly execPath?: string;
  readonly args?: string[];
}

export interface ElectronAppRestartDeps {
  readonly runningVersion: () => string;
  readonly pendingVersion: () => string | null;
  readonly ensureInstallable: () => Promise<void>;
  /** Instala a versão baixada; devolve se o instalador vai reabrir o app sozinho. */
  readonly installPending: () => boolean;
  /** Encerra o que é do Bento (views, Theia, navegadores) sem matar as sessões tmux. */
  readonly shutdown: () => void;
  readonly relaunch: (options: RelaunchOptions) => void;
  readonly exit: (code: number) => void;
  readonly env: NodeJS.ProcessEnv;
  readonly argv: ReadonlyArray<string>;
  /** Caminho do AppImage novo quando a instalação mudou o nome do arquivo; null = o mesmo `APPIMAGE`. */
  readonly installedPath: () => string | null;
  /** O Portable não se troca sozinho, e o antivírus pode barrar o instalador. */
  readonly updatesByHand: () => boolean;
  readonly openDownloadPage: () => void;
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
 * "Reiniciar agora" (R75): encerra sem matar o tmux (Claude e terminais seguem vivos e as abas voltam),
 * instala a versão baixada e abre de novo pelo arquivo novo. Encerra antes porque o instalador do
 * Windows fecha à força o Bento que demora a sair.
 */
export class ElectronAppRestartAdapter implements AppRestartGateway {
  public constructor(private readonly deps: ElectronAppRestartDeps) {}

  public runningVersion(): string {
    return this.deps.runningVersion();
  }

  public pendingVersion(): string | null {
    return this.deps.pendingVersion();
  }

  public ensureInstallable(): Promise<void> {
    return this.deps.ensureInstallable();
  }

  public restart(): void {
    this.deps.shutdown();
    const reopens = this.deps.installPending();
    if (!reopens) {
      this.deps.relaunch(relaunchOptions(this.deps.env, this.deps.argv, this.deps.installedPath()));
    }
    this.deps.exit(0);
  }

  public updatesByHand(): boolean {
    return this.deps.updatesByHand();
  }

  public openDownloadPage(): void {
    this.deps.openDownloadPage();
  }
}
