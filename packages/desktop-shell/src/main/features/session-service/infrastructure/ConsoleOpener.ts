import { type TerminalSize } from './sessionProtocol';

export interface ConsoleRequest {
  readonly program: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly size: TerminalSize;
  /** Já há texto na tela: o programa começa abaixo dele, sem limpar. */
  readonly cursor: { readonly row: number; readonly column: number } | null;
}

/** Um programa rodando num console sem janela. */
export interface OpenConsole {
  readonly pid: number;
  onData(listener: (data: string) => void): void;
  /** Saiu sozinho; depois de `close` não avisa. */
  onExit(listener: (code: number) => void): void;
  write(data: string): void;
  resize(size: TerminalSize): void;
  pause(): void;
  resume(): void;
  /** Fecha o console e quem está ligado nele. */
  close(): void;
}

export type ConsoleOpener = (request: ConsoleRequest) => Promise<OpenConsole>;
