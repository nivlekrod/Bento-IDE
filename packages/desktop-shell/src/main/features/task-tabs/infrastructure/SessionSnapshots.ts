import fs from 'node:fs';
import path from 'node:path';
import { type ScreenSnapshotSource, snapshotSessionsOfTab } from '@bento/core-domain';
import { type SessionScreens } from './SessionTerminals';

/** Foto guardada por sessão: o fim da tela (com cores), que é o que importa ao voltar. */
const MAX_PHOTO_BYTES = 200 * 1024;
const TAB_ID = /^[A-Za-z0-9_-]{1,100}$/;
const PHOTO_FILE = /^(bento_[A-Za-z0-9_.-]{1,160})\.txt$/;
const ESC = String.fromCharCode(27);
/** Linhas do fim que são só espaço ou reset de cor (a parte vazia da tela). */
const TRAILING_BLANK = new RegExp(`(?:\\n(?:\\s|${ESC}\\[[0-9;]*m)*)+$`);

export interface SnapshotTab {
  readonly id: string;
  readonly tmuxSessionName: string;
  readonly workspaceDirectory: string;
}

export interface SessionSnapshotsDeps {
  /** `<config do Bento>/session-snapshots` (pasta 0700, arquivos 0600). */
  readonly root: string;
  readonly screens: SessionScreens;
  readonly tabs: () => Promise<ReadonlyArray<SnapshotTab>>;
  /** Segredos de `<aba>/.bento/segredos.env` e a troca por `<segredo:CHAVE>` (como no histórico). */
  readonly secrets: (workspaceDirectory: string) => Promise<Readonly<Record<string, string>>>;
  readonly scrub: (text: string, secrets: Readonly<Record<string, string>>) => string;
  readonly maxBytes?: number;
}

interface KnownTab {
  readonly tab: SnapshotTab;
  readonly secrets: Readonly<Record<string, string>>;
}

/** Texto da tela pronto para guardar: sem o vazio do fim, só o fim se for grande, reset de cor no final. */
/** O tmux 3.2 (Ubuntu 22.04) escreve o aviso de painel morto dentro da tela; ele não é da saída. */
const DEAD_PANE_NOTICE = new RegExp(`^(?:${ESC}\\[[0-9;]*m)*Pane is dead \\(status [^)]*\\)(?:${ESC}\\[[0-9;]*m)*$`, 'gm');

export function photoText(raw: string, maxBytes = MAX_PHOTO_BYTES): string {
  const trimmed = raw.replace(DEAD_PANE_NOTICE, '').replace(TRAILING_BLANK, '');
  if (trimmed.trim().length === 0) {
    return '';
  }
  const bytes = Buffer.from(trimmed, 'utf8');
  const tail = bytes.length > maxBytes ? bytes.subarray(bytes.length - maxBytes).toString('utf8') : trimmed;
  // Cortou no meio: começa na linha seguinte (nada de escape pela metade).
  const clean = tail === trimmed ? tail : tail.slice(tail.indexOf('\n') + 1);
  return `${clean}${ESC}[0m\n`;
}

/**
 * Foto da tela dos terminais de cada aba (terminal comum e de comando; o Claude volta pela
 * conversa), como o tmux-resurrect: a cada 15 min e ao fechar o app. Depois de reiniciar o
 * computador, a sessão nova mostra a foto antes do shell. Só grava o que mudou; nunca sai da máquina.
 */
export class SessionSnapshots implements ScreenSnapshotSource {
  private known: ReadonlyArray<KnownTab> = [];

  public constructor(private readonly deps: SessionSnapshotsDeps) {}

  /** Abas e segredos atuais: a foto do fechamento (síncrona) usa o que foi lido aqui. */
  public async refresh(): Promise<void> {
    const tabs = (await this.deps.tabs()).filter((tab) => TAB_ID.test(tab.id));
    this.known = await Promise.all(tabs.map(async (tab) => ({ tab, secrets: await this.deps.secrets(tab.workspaceDirectory).catch(() => ({})) })));
  }

  /** Foto de todas as abas (timer de 15 min); devolve quantos arquivos mudaram. */
  public async capture(): Promise<number> {
    await this.refresh();
    return this.deps.screens.read((names) => this.wanted(names)).then((screens) => this.save(screens), () => 0);
  }

  /** Ao fechar o app: o processo sai logo depois, então tudo é síncrono. */
  public captureSync(): number {
    try {
      return this.save(this.deps.screens.readSync((names) => this.wanted(names)));
    } catch {
      return 0;
    }
  }

  public async list(tabId: string): Promise<ReadonlyArray<{ readonly sessionName: string; readonly file: string }>> {
    const dir = this.dirOf(tabId);
    const names = dir ? await fs.promises.readdir(dir).catch(() => [] as string[]) : [];
    return names.flatMap((name) => {
      const sessionName = PHOTO_FILE.exec(name)?.[1];
      return dir && sessionName ? [{ sessionName, file: path.join(dir, name) }] : [];
    });
  }

  /** Aba fechada: as fotos dela saem. */
  public async remove(tabId: string): Promise<void> {
    const dir = this.dirOf(tabId);
    if (dir) {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  }

  /** Na abertura: saem as fotos de abas que não existem mais. */
  public async pruneExcept(openTabIds: ReadonlySet<string>): Promise<number> {
    const names = await fs.promises.readdir(this.deps.root).catch(() => [] as string[]);
    const gone = names.filter((name) => !openTabIds.has(name));
    await Promise.all(gone.map((name) => fs.promises.rm(path.join(this.deps.root, name), { recursive: true, force: true })));
    return gone.length;
  }

  private dirOf(tabId: string): string | null {
    return TAB_ID.test(tabId) ? path.join(this.deps.root, tabId) : null;
  }

  private wanted(names: ReadonlyArray<string>): string[] {
    return this.known.flatMap(({ tab }) => snapshotSessionsOfTab(tab.tmuxSessionName, names));
  }

  /**
   * Grava (0600, pasta 0700) só a foto que mudou e apaga a de sessão que não existe mais. Aba sem
   * nenhuma sessão (tmux morto) não é tocada: as fotos antigas são o que vai voltar.
   */
  private save(screens: ReadonlyMap<string, string>): number {
    let changed = 0;
    for (const { tab, secrets } of this.known) {
      const names = snapshotSessionsOfTab(tab.tmuxSessionName, [...screens.keys()]);
      if (names.length > 0) {
        const photos = names.map((name) => [`${name}.txt`, photoText(this.deps.scrub(screens.get(name) ?? '', secrets), this.deps.maxBytes)] as const);
        changed += this.writeTab(tab.id, new Map(photos));
      }
    }
    return changed;
  }

  private writeTab(tabId: string, photos: ReadonlyMap<string, string>): number {
    const dir = this.dirOf(tabId);
    if (!dir) {
      return 0;
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    let changed = 0;
    for (const name of fs.readdirSync(dir).filter((file) => PHOTO_FILE.test(file) && !photos.get(file))) {
      fs.unlinkSync(path.join(dir, name));
      changed += 1;
    }
    for (const [name, text] of photos) {
      const file = path.join(dir, name);
      if (text.length > 0 && (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null) !== text) {
        fs.writeFileSync(file, text, { mode: 0o600 });
        changed += 1;
      }
    }
    return changed;
  }
}
