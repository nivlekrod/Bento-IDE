/** Uma ferramenta do MCP como a pessoa a vê em Ferramentas. */
export interface McpToolInfo {
  readonly name: string;
  readonly summary: string;
  /** Faz várias etapas numa chamada só (poupa idas e voltas do Claude). */
  readonly composite?: true;
  /** Executa código livre na página: o Claude pede aprovação antes. */
  readonly freeCode?: true;
}

export interface McpToolGroup {
  readonly title: string;
  readonly tools: ReadonlyArray<McpToolInfo>;
}

/** bento-ide: o teste de fitness confere que bate com as ferramentas que o MCP serve. */
export const IDE_TOOL_GROUPS: ReadonlyArray<McpToolGroup> = [
  {
    title: 'Ver o que está no editor',
    tools: [
      { name: 'get_workspace_context', summary: 'Arquivo ativo, cursor, seleção, arquivos abertos e erros, de uma vez.', composite: true },
      { name: 'get_active_editor', summary: 'Arquivo ativo, linguagem e cursor.' },
      { name: 'get_editor_selection', summary: 'Texto selecionado e onde ele está.' },
      { name: 'get_cursor_position', summary: 'Linha e coluna do cursor.' },
      { name: 'get_active_file_content', summary: 'Conteúdo do arquivo como está no editor, mesmo sem salvar.' },
      { name: 'get_open_files', summary: 'Arquivos abertos e quais têm mudanças não salvas.' },
      { name: 'get_diagnostics', summary: 'Erros e avisos de um arquivo ou da pasta toda.' }
    ]
  },
  {
    title: 'Abrir e mostrar',
    tools: [
      { name: 'open_file', summary: 'Abre um arquivo no editor.' },
      { name: 'open_file_at_line', summary: 'Abre um arquivo já na linha certa.' },
      { name: 'reveal_file', summary: 'Mostra o arquivo no explorador.' },
      { name: 'show_diff', summary: 'Mostra a diferença entre duas versões lado a lado.' },
      { name: 'execute_ide_command', summary: 'Roda um comando do IDE (os da paleta de comandos).' }
    ]
  },
  {
    title: 'Editar',
    tools: [
      { name: 'apply_edit', summary: 'Propõe uma edição que você aprova no editor; aprovada, já volta com os erros do arquivo.', composite: true },
      { name: 'check_edit', summary: 'Confere se a edição pendente foi aprovada.' }
    ]
  },
  {
    title: 'Ambiente',
    tools: [
      { name: 'open_local_app', summary: 'Confere se o app local está no ar e já abre no Navegador.', composite: true },
      { name: 'browser_here', summary: 'Traz o navegador desta aba e avisa se o bento-browser está ligado no de outra aba ou worktree.', composite: true },
      { name: 'scroll_page', summary: 'Rola a página (fim, topo, pixels ou até um texto) sem snapshot; acha o bloco que rola em apps de página única.', composite: true },
      { name: 'close_browser', summary: 'Fecha o navegador desta aba; ele volta sozinho no próximo uso.' },
      { name: 'click_smart', summary: 'Clica e, se o clique normal falhar, diz por quê (animação, algo por cima, fora da tela) e contorna.', composite: true },
      { name: 'list_environment_resources', summary: 'Worktrees, containers, volumes e imagens do projeto (só leitura).' }
    ]
  },
  {
    title: 'Abas e worktrees',
    tools: [
      { name: 'create_worktree', summary: 'Cria a worktree em worktrees/<tarefa>, já com links e .env, e a mostra nesta aba.', composite: true },
      { name: 'open_tab', summary: 'Abre uma aba nova em segundo plano com um Claude próprio já no pedido.', composite: true },
      { name: 'list_tabs', summary: 'Lista as abas abertas do workspace (ou de todos) e o que roda em cada uma: terminal, Claude e comandos.' }
    ]
  },
  {
    title: 'Fluxos salvos (repetir sem IA)',
    tools: [
      { name: 'save_flow', summary: 'Salva como script os passos do navegador, com asserções finais; senha vira segredo local, nunca fica no arquivo.', composite: true },
      { name: 'run_saved_flow', summary: 'Repete um fluxo salvo sem IA, com parâmetros, e diz só o passo que falhou, com print.', composite: true },
      { name: 'save_session', summary: 'Guarda o login do navegador da aba como perfil (ex.: qa.autora), fora do git.', composite: true },
      { name: 'use_session', summary: 'Troca de papel numa chamada; se a sessão venceu, refaz o login sozinho pelo fluxo salvo.', composite: true }
    ]
  },
  {
    title: 'Gravação e Quadro',
    tools: [
      { name: 'prepare_recording', summary: 'Lê o tamanho real da janela da aba e devolve o tamanho certo para gravar.', composite: true },
      { name: 'finish_recording', summary: 'Depois de gravar: confere o vídeo (vazio não vira GIF), gera o GIF e desenha os passos no Quadro.', composite: true },
      { name: 'check_video', summary: 'Confere um vídeo: duração, quadros, resolução, imagem parada e página menor que o vídeo.', composite: true },
      { name: 'convert_video_to_gif', summary: 'Converte um vídeo gravado em GIF.' },
      { name: 'erase_from_board', summary: 'Apaga do Quadro os itens que contêm um texto, ou tudo; os cartões dos agentes ficam.' },
      { name: 'write_on_board', summary: 'Põe texto no Quadro no formato pedido: texto ou checklist sem caixa, lista, notas, nota ou fluxo com caixas e setas.' },
      { name: 'read_board', summary: 'Lê o Quadro só em texto (itens e ligações), com filtro, sem gastar com a cena inteira.', composite: true },
      { name: 'draw_flow_on_board', summary: 'Desenha um fluxo no Quadro com o print de cada tela.' }
    ]
  },
  {
    title: 'Lembretes',
    tools: [
      { name: 'add_reminder', summary: 'Cria um lembrete do workspace (título e texto com ☐/☑), com cartão na área Lembretes do Quadro.' },
      { name: 'update_reminder', summary: 'Edita título ou texto de um lembrete, ou marca como feito (fica riscado no Quadro).' },
      { name: 'list_reminders', summary: 'Lista os lembretes do workspace com id, título, estado e o começo do texto.' },
      { name: 'remove_reminder', summary: 'Remove um lembrete e o cartão dele; só quando você pedir.' }
    ]
  }
];

/** bento-browser (Playwright): as mais usadas. */
export const BROWSER_TOOL_GROUPS: ReadonlyArray<McpToolGroup> = [
  {
    title: 'Navegar e agir',
    tools: [
      { name: 'browser_navigate', summary: 'Abre um endereço.' },
      { name: 'browser_find', summary: 'Acha só os elementos procurados (bem mais barato que ler a página toda).' },
      { name: 'browser_snapshot', summary: 'Lê a página inteira como texto, com os elementos clicáveis.' },
      { name: 'browser_click', summary: 'Clica num elemento.' },
      { name: 'browser_type', summary: 'Digita num campo.' },
      { name: 'browser_fill_form', summary: 'Preenche vários campos de uma vez.', composite: true },
      { name: 'browser_tabs', summary: 'Lista, abre e troca abas.' }
    ]
  },
  {
    title: 'Conferir (passou ou falhou)',
    tools: [
      { name: 'browser_verify_text_visible', summary: 'Confere se um texto está na tela.' },
      { name: 'browser_verify_element_visible', summary: 'Confere se um elemento está na tela.' },
      { name: 'browser_verify_value', summary: 'Confere o valor de um campo.' },
      { name: 'browser_wait_for', summary: 'Espera um texto aparecer ou sumir.' },
      { name: 'browser_generate_locator', summary: 'Gera um seletor estável (papel e nome) para um elemento.' }
    ]
  },
  {
    title: 'Inspecionar',
    tools: [
      { name: 'browser_take_screenshot', summary: 'Tira um print da página.' },
      { name: 'browser_console_messages', summary: 'Mensagens do console, filtráveis por nível.' },
      { name: 'browser_network_requests', summary: 'Requisições feitas pela página.' },
      { name: 'browser_network_request', summary: 'Detalhe de uma requisição, inclusive o corpo da resposta.' },
      { name: 'browser_evaluate', summary: 'Roda JavaScript na página.', freeCode: true },
      { name: 'browser_run_code_unsafe', summary: 'Roda um script Playwright livre.', freeCode: true }
    ]
  },
  {
    title: 'Sessão (perfis de login)',
    tools: [
      { name: 'browser_storage_state', summary: 'Salva a sessão (cookies e armazenamento) num arquivo.' },
      { name: 'browser_set_storage_state', summary: 'Restaura uma sessão salva, trocando de usuário de uma vez.' }
    ]
  },
  {
    title: 'Gravar',
    tools: [
      { name: 'browser_start_video', summary: 'Começa a gravar a página em vídeo.' },
      { name: 'browser_video_chapter', summary: 'Marca uma etapa no vídeo.' },
      { name: 'browser_stop_video', summary: 'Para a gravação e salva em .bento/gravacoes.' }
    ]
  }
];
