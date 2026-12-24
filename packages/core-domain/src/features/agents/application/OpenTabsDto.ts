import { type ClaudeSessionState } from '../domain/TabSessionStates';

/** Uma aba do registro com as sessões dela (sem tela, comando nem ambiente). */
export interface OpenTabDto {
  readonly id: string;
  readonly index: number;
  readonly title: string;
  /** A aba que fez a pergunta. */
  readonly current: boolean;
  /** A aba que está na tela da pessoa. */
  readonly visible: boolean;
  /** Pasta relativa à do projeto (`.` = a própria); absoluta só se estiver fora dela. */
  readonly dir: string;
  /** Nome do projeto, só quando o workspace tem mais de um. */
  readonly project: string | null;
  readonly worktree: boolean;
  readonly branch: string | null;
  readonly terminal: boolean;
  readonly claude: ClaudeSessionState;
  readonly commands: number;
}

export interface OpenTabsWorkspaceDto {
  readonly id: string;
  readonly name: string;
  /** Pastas dos projetos do workspace (normalmente uma). */
  readonly folders: ReadonlyArray<string>;
  /** Abas do workspace no registro, mesmo as cortadas pelo limite. */
  readonly count: number;
  readonly tabs: ReadonlyArray<OpenTabDto>;
}

export interface OpenTabsDto {
  readonly workspaces: ReadonlyArray<OpenTabsWorkspaceDto>;
  readonly total: number;
  readonly shown: number;
}
