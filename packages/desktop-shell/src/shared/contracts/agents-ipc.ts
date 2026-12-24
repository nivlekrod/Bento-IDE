import { type AgentsOverviewDto, type BoardDigest, type TabsMemoryDto } from '@bento/core-domain';
import { type IpcResponse } from './ipc-response';
import { type RemindersBridgeApi } from './reminders-ipc';

export const AGENTS_IPC_CHANNELS = {
  LIST: 'bento:agents:list',
  /** Memória de cada aba (R70): a Central pede a cada 10 s e o main guarda a leitura por 10 s. */
  MEMORY: 'bento:agents:memory',
  LOAD_BOARD: 'bento:agents:board:load',
  SAVE_BOARD: 'bento:agents:board:save',
  FLOW_ADDED: 'bento:agents:board:flow-added',
  BOARD_DIGEST: 'bento:agents:board:digest'
} as const;

/** O que as ferramentas do Quadro acabaram de gravar: itens novos ou apagados. */
export interface BoardFlowAddedDto {
  readonly workspaceId: string;
  readonly elements: ReadonlyArray<unknown>;
  readonly files: Readonly<Record<string, unknown>>;
  readonly removedIds?: ReadonlyArray<string>;
  /** Cartões dos lembretes: elemento com o mesmo id substitui o que está no quadro. */
  readonly replace?: boolean;
}

export interface AgentsBridgeApi {
  list(): Promise<IpcResponse<AgentsOverviewDto>>;
  memory(): Promise<IpcResponse<TabsMemoryDto>>;
  /** Quadro (cena do Excalidraw serializada) do workspace; null se ainda não existe. */
  loadBoard(workspaceId: string): Promise<IpcResponse<string | null>>;
  saveBoard(workspaceId: string, scene: string): Promise<IpcResponse<null>>;
  /** Quadro só em texto; com filtro, só os itens que contêm o texto (tags de lembrete). */
  boardDigest(workspaceId: string, filter?: string): Promise<IpcResponse<BoardDigest>>;
  onFlowAdded(listener: (flow: BoardFlowAddedDto) => void): () => void;
  /** Lembretes do workspace (R79), que viram cartões na área "Lembretes" do Quadro. */
  readonly reminders: RemindersBridgeApi;
}
