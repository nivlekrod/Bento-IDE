import { type TabMemory } from '../../resources';
import { type WorkspaceReminder } from '../../workspaces';
import { type AgentStatus } from '../domain/AgentStatus';

export interface AgentNodeDto {
  readonly tabId: string;
  readonly tabIndex: number;
  readonly tabTitle: string;
  readonly branchName: string | null;
  readonly isRootTab: boolean;
  /** O nome da aba (o mesmo da barra de abas; renomear lá muda aqui). */
  readonly title: string;
  /** Título da conversa que o Claude deu, só com ele rodando (vai na dica do bloco). */
  readonly conversation: string | null;
  readonly status: AgentStatus;
  readonly lastActivityAt: string | null;
}

export interface AgentProjectDto {
  readonly projectId: string;
  readonly projectName: string;
  readonly agents: ReadonlyArray<AgentNodeDto>;
}

export interface AgentWorkspaceDto {
  readonly workspaceId: string;
  readonly workspaceName: string;
  /** Linha de cor do workspace (`WorkspaceColor`); null = sem cor. */
  readonly color: string | null;
  /** Lembretes do workspace (R79). */
  readonly reminders: ReadonlyArray<WorkspaceReminder>;
  readonly projects: ReadonlyArray<AgentProjectDto>;
}

export interface AgentsOverviewDto {
  readonly generatedAt: string;
  readonly workspaces: ReadonlyArray<AgentWorkspaceDto>;
}

/**
 * Memória de uma aba (bytes): as partes do `TabMemoryGateway` (Claude e MCPs, navegador, terminal,
 * terminais de comando) e a view do Theia.
 */
export interface TabMemoryDto extends TabMemory {
  readonly tabId: string;
  /** Processo da view do Theia; null = aba sem view agora (fora do pool ou aberta sem tela). */
  readonly view: number | null;
  /** Soma de tudo, view inclusa. */
  readonly all: number;
}

export interface TabsMemoryDto {
  readonly generatedAt: string;
  readonly tabs: ReadonlyArray<TabMemoryDto>;
}
