import { type SkippedFolder } from './SkipFolders';
import { type TaskTabCheckout } from './TaskTab';

/** Até 3 worktrees por chamada (uma por repositório da pasta mãe), criadas em paralelo. */
export const MAX_WORKTREES_PER_CALL = 3;

export interface CreateWorktreesRequest {
  readonly projectRootPath: string;
  /** Nome da tarefa: vira a pasta `<raiz>/worktrees/<tarefa>` e a branch nova. */
  readonly task: string;
  readonly branchName: string;
  /** Repositório único: branch de origem; ausente = branch atual. */
  readonly baseBranch?: string;
  /** Pasta mãe: repositórios (caminho relativo) com a branch de origem de cada um. */
  readonly repositories?: ReadonlyArray<{ readonly repositoryPath: string; readonly baseBranch?: string; readonly skipFolders?: ReadonlyArray<string> }>;
  /** Repositório único: pastas que a worktree não baixa (sparse checkout), desligado por padrão. */
  readonly skipFolders?: ReadonlyArray<string>;
  /** Pastas compartilhadas do projeto (symlinks), além das automáticas (`.claude/skills`...). */
  readonly sharedPaths?: ReadonlyArray<string>;
}

export interface CreatedWorktrees {
  /** Pasta para uma aba trabalhar: a worktree (repositório único) ou a pasta do ambiente (pasta mãe). */
  readonly directory: string;
  readonly checkouts: ReadonlyArray<TaskTabCheckout>;
  readonly skipped?: ReadonlyArray<SkippedFolder>;
  /** Avisos que a pessoa precisa ver (ex.: base do servidor sem atualizar porque ele não respondeu). */
  readonly notices?: ReadonlyArray<string>;
}

/** Worktrees criadas pelo Bento (MCP `create_worktree`/`open_tab`), já com a configuração do projeto. */
export interface TabWorktreeGateway {
  /** Tudo ou nada: falha no meio desfaz o que esta chamada criou. */
  create(request: CreateWorktreesRequest): Promise<CreatedWorktrees>;
  /** Desfaz uma criação (a aba não chegou a registrar). */
  discard(created: CreatedWorktrees): Promise<void>;
  /** Worktree que já existia e virou pasta de aba: recebe a mesma configuração (links e `.env`), sem sobrescrever. */
  setup(projectRootPath: string, directory: string, sharedPaths: ReadonlyArray<string>): Promise<void>;
}

/** Projeto da aba: pasta vinculada, pastas compartilhadas e branches principais. */
export interface TabProject {
  readonly name: string;
  readonly rootPath: string;
  readonly sharedPaths: ReadonlyArray<string>;
  readonly mainBranches: ReadonlyArray<string>;
}

export interface TabProjectLocator {
  locate(workspaceId: string, projectId: string): Promise<TabProject | null>;
}

/** Nome de branch aceito (o `git check-ref-format` ainda confere no adaptador). */
export function isValidBranchName(name: string): boolean {
  return (
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(name) &&
    !name.includes('..') &&
    !name.includes('//') &&
    !name.endsWith('/') &&
    !name.endsWith('.') &&
    !name.endsWith('.lock')
  );
}

/** Pasta da tarefa dentro de `worktrees/`: minúsculas, sem barra. */
export function worktreeFolderName(task: string): string {
  const slug = task
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return slug.slice(0, 60) || 'tarefa';
}
