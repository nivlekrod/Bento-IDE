import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface PersistedTabRecord {
  readonly workspaceDirectory: string;
  readonly tmuxSessionName: string;
}

interface PersistedTabsFile {
  readonly version: number;
  readonly tabs: ReadonlyArray<PersistedTabRecord>;
}

const nativeDir = (raw: string): string => path.resolve(raw.startsWith('file:') ? fileURLToPath(raw) : raw.trim());

/** A mesma pasta, do jeito do sistema (no Windows, sem diferença de caixa). */
const sameDir = (left: string, right: string): boolean => path.relative(left, right) === '';

export class TmuxSessionResolver {
  public constructor(
    private readonly tabsFilePath: string = TmuxSessionResolver.defaultTabsPath(),
    private readonly tmuxSocketPath: string = TmuxSessionResolver.defaultSocketPath()
  ) {}

  public static defaultTabsPath(): string {
    const override = process.env['BENTO_TABS_PATH']?.trim();
    if (override && override.length > 0) {
      return override;
    }
    const xdgConfig = process.env['XDG_CONFIG_HOME']?.trim();
    const base = xdgConfig && xdgConfig.length > 0 ? xdgConfig : path.join(os.homedir(), '.config');
    return path.join(base, 'bento', 'tabs.json');
  }

  public static defaultSocketPath(): string {
    const override = process.env['BENTO_TMUX_SOCKET']?.trim();
    if (override && override.length > 0) {
      return override;
    }
    const runtimeDir = process.env['XDG_RUNTIME_DIR']?.trim();
    const base =
      runtimeDir && runtimeDir.length > 0
        ? path.join(runtimeDir, 'bento-tmux')
        : path.join(os.tmpdir(), `bento-tmux-${process.getuid?.() ?? 'user'}`);
    return path.join(base, 'bento.sock');
  }

  public getSocketPath(): string {
    return this.tmuxSocketPath;
  }

  public resolveSessionForDirectory(workingDirectory: string): string | null {
    if (!fs.existsSync(this.tabsFilePath)) {
      return null;
    }

    try {
      const raw = fs.readFileSync(this.tabsFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedTabsFile>;
      if (!Array.isArray(parsed.tabs)) {
        return null;
      }

      const targetDir = nativeDir(workingDirectory);
      const match = parsed.tabs.find(
        (tab) =>
          typeof tab.workspaceDirectory === 'string' &&
          typeof tab.tmuxSessionName === 'string' &&
          sameDir(nativeDir(tab.workspaceDirectory), targetDir)
      );
      return match?.tmuxSessionName ?? null;
    } catch {
      return null;
    }
  }
}
