import { MessageService } from '@theia/core/lib/common/message-service';
import { EnvVariablesServer } from '@theia/core/lib/common/env-variables';
import { OS } from '@theia/core/lib/common/os';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { FileNavigatorContribution } from '@theia/navigator/lib/browser/navigator-contribution';
import { LocalFileLinkProvider } from '@theia/terminal/lib/browser/terminal-file-link-provider';
import type { TerminalLink } from '@theia/terminal/lib/browser/terminal-link-provider';
import type { TerminalWidget } from '@theia/terminal/lib/browser/base/terminal-widget';

import { fileUri } from './nativePaths.js';
import { type LinkTarget, parseTerminalLink, resolveTerminalFile, type TerminalFileSystem } from './terminalFileResolution.js';
import { findRescueSources, looksLikeFile } from './terminalFileRescue.js';
import { bareFileNames, directoryEndingWith, normalizeRelativeTerm } from './terminalLinkPaths.js';

const MAX_CANDIDATES = 200;
/** Quanto tempo vale a resposta "esse nome existe?" de um nome sem pasta (a busca roda no hover). */
const BARE_NAME_CACHE_MS = 30_000;
const BARE_NAME_CACHE_SIZE = 500;

/**
 * Ctrl+click em caminhos do terminal: abre arquivos (inclusive `arquivo:linha:coluna`) e, quando o
 * caminho é uma pasta, revela no explorador. O arquivo é procurado na pasta da aba (raiz ou
 * worktree), no workspace e nas worktrees git do repositório, inclusive fora do workspace aberto
 * (`terminalFileResolution.ts`). Nome sem pasta (`Modal.spec.ts`) só vira link se o arquivo existir.
 * Não lê nem altera o que o terminal imprime.
 */
@injectable()
export class BentoTerminalLinkProvider extends LocalFileLinkProvider {
  @inject(FileNavigatorContribution)
  private readonly navigator!: FileNavigatorContribution;

  @inject(MessageService)
  private readonly messages!: MessageService;

  @inject(EnvVariablesServer)
  private readonly env!: EnvVariablesServer;

  private readonly bareNames = new Map<string, { readonly at: number; readonly exists: Promise<boolean> }>();

  override async provideLinks(line: string, terminal: TerminalWidget): Promise<TerminalLink[]> {
    const links: TerminalLink[] = [];
    const regExp = await this.createRegExp();
    let found: RegExpExecArray | null;
    while ((found = regExp.exec(line))) {
      const match = found[0];
      const searchTerm = await this.extractPath(match);
      if (searchTerm) {
        links.push({
          startIndex: regExp.lastIndex - match.length,
          length: match.length,
          handle: () => this.openTarget(match, searchTerm, terminal)
        });
      }
    }
    for (const bare of bareFileNames(line)) {
      if (await this.bareNameExists(bare.text, terminal)) {
        links.push({ startIndex: bare.startIndex, length: bare.text.length, handle: () => this.openTarget(bare.text, bare.text, terminal) });
      }
    }
    return links;
  }

  private bareNameExists(text: string, terminal: TerminalWidget): Promise<boolean> {
    const path = parseTerminalLink(text)?.path;
    if (!path) {
      return Promise.resolve(false);
    }
    const key = `${terminal.id}\0${path}`;
    const cached = this.bareNames.get(key);
    if (cached && Date.now() - cached.at < BARE_NAME_CACHE_MS) {
      return cached.exists;
    }
    if (this.bareNames.size >= BARE_NAME_CACHE_SIZE) {
      this.bareNames.clear();
    }
    const exists = this.candidates(path, terminal).then((found) => found.length > 0, () => false);
    this.bareNames.set(key, { at: Date.now(), exists });
    return exists;
  }

  private async openTarget(match: string, searchTerm: string, terminal: TerminalWidget): Promise<void> {
    const target = parseTerminalLink(match);
    const outcome = target && !/[\\/]$/.test(searchTerm) ? await this.openFile(target, terminal) : 'missing';
    if (outcome !== 'missing') {
      return;
    }
    const directory = await this.findDirectory(searchTerm, terminal);
    if (directory) {
      await this.navigator.selectFileNode(directory);
      await this.navigator.openView({ activate: false, reveal: true });
      return;
    }
    const path = target?.path ?? searchTerm;
    const rescue = 'Trazer para a worktree';
    const answer = await this.messages.warn(
      `Arquivo não encontrado: ${path}. Procurei na pasta da aba, no workspace e nas worktrees git do projeto.`,
      ...(looksLikeFile(path) ? [rescue] : [])
    );
    if (answer === rescue) {
      await this.bringToWorktree(path, terminal);
    }
  }

  /** Copia um arquivo de mesmo nome de outra worktree/raiz para a pasta da aba, no mesmo caminho relativo. */
  private async bringToWorktree(path: string, terminal: TerminalWidget): Promise<void> {
    const cwd = (await this.getCwd(terminal)).path.toString();
    const sources = await findRescueSources(
      { path, cwd, workspaceRoots: this.workspaceService.tryGetRoots().map((root) => root.resource.path.toString()), home: new URI(await this.env.getHomeDirUri()).path.toString() },
      this.diskPort()
    );
    if (sources.length === 0) {
      void this.messages.info(`Não achei "${path.split(/[\\/]/).pop()}" em nenhuma worktree ou na raiz do projeto, ou ele já existe na aba.`);
      return;
    }
    const chosen =
      sources.length > 1
        ? (await this.quickInputService.showQuickPick(
            sources.map((item) => ({ label: item.source.split('/').pop() ?? item.source, description: item.source, item })),
            { placeholder: 'De onde trazer o arquivo (mais recente primeiro)' }
          ))?.item
        : sources[0];
    if (!chosen) {
      return;
    }
    await this.fileService.createFolder(fileUri(chosen.destination).parent);
    await this.fileService.copy(fileUri(chosen.source), fileUri(chosen.destination), { overwrite: false });
    void this.messages.info(`Copiado para ${chosen.destination}`);
    await this.openURI(fileUri(chosen.destination));
  }

  /** Abre o arquivo (na linha/coluna, se houver); com vários candidatos, a pessoa escolhe. */
  private async openFile(target: LinkTarget, terminal: TerminalWidget): Promise<'opened' | 'cancelled' | 'missing'> {
    const candidates = await this.candidates(target.path, terminal);
    if (candidates.length === 0) {
      return 'missing';
    }
    const chosen = candidates.length > 1 ? await this.pickCandidate(candidates) : candidates[0];
    if (!chosen) {
      return 'cancelled';
    }
    const position = target.line ? { line: target.line - 1, character: (target.column ?? 1) - 1 } : undefined;
    await this.openURI(fileUri(chosen), position);
    return 'opened';
  }

  private async candidates(path: string, terminal: TerminalWidget): Promise<string[]> {
    return resolveTerminalFile(
      {
        path,
        cwd: (await this.getCwd(terminal)).path.toString(),
        workspaceRoots: this.workspaceService.tryGetRoots().map((root) => root.resource.path.toString()),
        home: new URI(await this.env.getHomeDirUri()).path.toString()
      },
      this.diskPort()
    );
  }

  /** Mesmo caminho em várias worktrees: a pessoa escolhe; o mais recente vem primeiro. */
  private async pickCandidate(candidates: ReadonlyArray<string>): Promise<string | undefined> {
    const items = candidates.map((path) => ({ label: path.split('/').pop() ?? path, description: path, path }));
    const picked = await this.quickInputService.showQuickPick(items, { placeholder: 'O arquivo existe em mais de um lugar (mais recente primeiro)' });
    return picked?.path;
  }

  private diskPort(): TerminalFileSystem {
    const stat = async (path: string) => {
      try {
        return await this.fileService.resolve(fileUri(path), { resolveMetadata: true });
      } catch {
        return undefined;
      }
    };
    return {
      isFile: async (path) => (await stat(path))?.isFile ?? false,
      readText: async (path) => ((await stat(path))?.isFile ? (await this.fileService.read(fileUri(path))).value : undefined),
      listDirectory: async (path) => (await stat(path))?.children?.map((child) => child.name) ?? [],
      modifiedAt: async (path) => (await stat(path))?.mtime ?? 0,
      findFiles: async (term, roots) =>
        (await this.searchService.find(term, { rootUris: roots.map((root) => fileUri(root).toString()), fuzzyMatch: false, limit: MAX_CANDIDATES })).map((file) =>
          new URI(file).path.toString()
        )
    };
  }

  private async findDirectory(searchTerm: string, terminal: TerminalWidget): Promise<URI | undefined> {
    const term = normalizeRelativeTerm(OS.backend.isWindows ? searchTerm.replaceAll('\\', '/') : searchTerm);
    if (!term) {
      return undefined;
    }
    const cwd = await this.getCwd(terminal);
    const direct = cwd.resolve(term);
    if (await this.isDirectory(direct)) {
      return direct;
    }
    const roots = this.workspaceService.tryGetRoots().map((root) => root.resource.toString());
    const files = await this.searchService.find(term, {
      rootUris: [cwd.toString(), ...roots],
      fuzzyMatch: true,
      limit: MAX_CANDIDATES
    });
    const directories = new Map<string, URI>();
    for (const file of files) {
      const uri = new URI(file);
      const dir = directoryEndingWith(uri.path.toString(), term);
      if (dir) {
        directories.set(dir, uri.withPath(dir));
      }
    }
    return directories.size === 1 ? [...directories.values()][0] : undefined;
  }

  private async isDirectory(uri: URI): Promise<boolean> {
    try {
      return (await this.fileService.resolve(uri)).isDirectory;
    } catch {
      return false;
    }
  }
}
