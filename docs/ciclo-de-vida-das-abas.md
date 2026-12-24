# Ciclo de vida das abas (processos e memória)

Cada aba tem uma pasta, duas sessões tmux fixas, os terminais de comando e um navegador headless. Esta página diz o que nasce e morre com ela. No Windows, onde se lê tmux, leia o serviço de sessões do Bento (R82).

## Pasta da aba e worktrees (R66)
- A aba não tem mais uma worktree própria. O "+" abre na pasta do projeto (repositório único) ou na pasta mãe, em menos de 1 s, e grava na aba a branch base escolhida e, na pasta mãe, os repositórios marcados. Várias abas podem ficar na mesma pasta: mexem nos mesmos arquivos e na mesma branch (o "+" avisa). Abrir numa worktree que já existe ("Entrar" em Recursos) continua igual.
- Worktree só pelo Claude da aba, com a ferramenta `create_worktree` do bento-ide: `<projeto>/worktrees/<tarefa>` (pasta mãe: `<projeto>/worktrees/<tarefa>/<repo>`, até 3 repositórios em paralelo), branch nova com o nome pedido, base = a pedida, senão a da aba, senão a principal do projeto. A pasta `worktrees/` sai do git do projeto pelo `.git/info/exclude`. Falha no meio desfaz o que foi criado.
- Configuração do projeto, sozinha, em toda worktree que o Bento cria ou adota: `.env` copiado, `node_modules`/`.venv` por link quando o lockfile bate, as pastas compartilhadas da pasta vinculada e `.claude/skills`/`.claude/commands` por link. No Windows a pasta entra por junction e o arquivo por hardlink; em outro disco o arquivo é copiado e o aviso sai na resposta do `create_worktree`. Nada é sobrescrito.
- A worktree criada é gravada nos checkouts da aba que pediu: a branch da barra, a lista "Modificados" (com o caminho `worktrees/<tarefa>/...`) e Recursos (com a aba como dona) passam a mostrá-la. A conversa do Claude continua a mesma; como a pasta fica dentro da pasta da aba, o explorador do Theia já mostra e o Claude edita sem pedir permissão por arquivo.
- `git worktree add` pelo Bash do Claude fica negado (`--disallowedTools`) quando o MCP do IDE sobe junto; sem o MCP, volta a valer.
- `open_tab`: o Claude abre uma aba nova (uma por chamada) no mesmo projeto, em segundo plano, na pasta da aba de origem (`same`), numa worktree dela (`worktree`) ou numa worktree nova (`new_worktree`). O main cria o tmux e a sessão `<aba>_claude` já com o pedido e um cabeçalho (de qual aba veio, as worktrees e branches dela e o que já vem por link); quando a pessoa entra na aba, a view só se conecta. O pedido vale uma vez: ↺ e a retomada abrem sem ele.
- Renomear tarefa (R72): o lápis ao lado das branches da aba troca o nome da aba e a branch em todos os repositórios dela (`git branch -m`), juntos; se um falhar, os outros voltam. A pasta não muda com a aba aberta (o Claude retoma pelo caminho). A branch já enviada ao remoto e o MR continuam com o nome antigo.
- Pastas pesadas fora da worktree (R72): `skip_folders` na `create_worktree` (desligado por padrão) cria a worktree sem essas pastas (sparse checkout só nela) e a resposta diz o tamanho de cada uma. `git sparse-checkout disable` na worktree traz de volta.
- Limite: ferramentas do projeto que varrem a pasta inteira (tsconfig com `**/*`, testes, lint) podem enxergar `worktrees/`; se atrapalhar, ponha `worktrees/` no ignore delas.

## O que é de cada aba
- Sessão `<aba>`: o terminal comum.
- Sessão `<aba>_claude`: o Claude Code e os MCPs que ele sobe (`bento-ide` por HTTP, `bento-browser`, os do usuário e os do projeto).
- Sessões `<aba>_cmd<n>`: um terminal por comando do Claude (espelho de comandos). Ao terminar o comando, a sessão fica só com a saída na tela (`remain-on-exit` do tmux), sem processo nenhum. No máximo 10 por aba (`COMMAND_SESSION_LIMIT`): passou disso, fecha o mais antigo já terminado e a aba dele some do Theia.
- Histórico de comandos (painel "Comandos" no Theia): cada comando espelhado (entra como "rodando" no começo; o fim troca o mesmo registro), com a saída (o fim, até 200 KB; 20 MB por aba), em `<config do Bento>/command-history/<aba>/` (0600, pasta 0700; `BENTO_COMMAND_HISTORY_DIR` sobrescreve), com os valores de `<aba>/.bento/segredos.env` trocados por `<segredo:CHAVE>`. Nunca vai para o log nem sai da máquina.
- Fotos das telas: o fim da tela do terminal comum e dos de comando (até 200 KB cada, com cores), em `<config do Bento>/session-snapshots/<aba>/` (0600, pasta 0700; `BENTO_SESSION_SNAPSHOTS_DIR` sobrescreve), com os segredos da aba trocados. Ver "Reiniciar o computador".
- Navegador: proxy na porta `39300 + portOffset` e, só quando usado, um Chromium headless (ver `navegador-integrado.md`).
- Regras no `core-domain/features/task-tabs/domain/TabSessions.ts`; a decisão de hibernar no `core-domain/features/agents/domain/IdleClaudePolicy.ts`.

## Fechar a aba
1. `CloseTaskTabUseCase` encerra as duas sessões (`sessionsOfTab`) e apaga só as worktrees da aba (os checkouts gravados e a worktree das abas antigas), nunca a pasta do projeto, worktree adotada nem pasta que outra aba usa; com alteração não commitada ou commit só naquela branch, pergunta antes (R20). Vale também para remover projeto do workspace (`ReleaseProjectTabsUseCase`).
2. `TmuxCliSessionAdapter.killSession` lê a árvore de processos dos panes antes do `kill-session`, e depois manda `SIGTERM`, espera 1,5 s e `SIGKILL` no que sobrou. Processo que ignora `SIGHUP` (MCP, `nohup`) não fica para trás.
3. O navegador da aba para, o perfil é apagado e o proxy fecha a porta.
4. O histórico de comandos e as fotos das telas da aba são apagados.

Fechar o **app** não fecha as sessões tmux, de propósito: as conversas continuam quando o Bento abre de novo. Só os navegadores morrem com o app.

## Abrir o Bento
- `ReapOrphanSessionsUseCase`: encerra as sessões `bento_*` e `bento_*_claude` sem aba salva em `tabs.json` (aba fechada à força, versões antigas que não encerravam a `_claude`) e os terminais de comando além dos 10 mais novos de cada aba. No log fica só a contagem, sem nomes.
- O histórico de comandos, as fotos das telas e a conversa guardada de abas que não existem mais são apagados.
- `RestoreAfterRebootUseCase` (ver abaixo): roda uma vez, ao lado do `ReapOrphanSessionsUseCase`.
- `OrphanBrowserReaper`: encerra Chromium com perfil na pasta `browser` do Bento e apaga os perfis.

## Reiniciar o computador (R65)
O tmux morre com o PC. Inspirado no tmux-resurrect/continuum:
- Foto: a cada 15 min e ao fechar o app, `capture-pane -epJ` de cada sessão da aba com conteúdo (terminal comum e de comando; o Claude não precisa). Uma chamada só do tmux para todas, e só grava o arquivo que mudou. Terminal que fechou perde a foto.
- Reinício = há abas em `tabs.json` e nenhuma sessão `bento_*` no tmux. Fechar e abrir o app não conta (as sessões ficam vivas) e nada é restaurado.
- Ao abrir depois do reinício: cada sessão com foto é criada de novo mostrando a foto (`cat` do arquivo) e então o shell da pessoa (`$SHELL -l`); terminal de comando volta só com a tela, sem processo. Sessão que já existe nunca é tocada. O Claude volta pela conversa da aba (`--resume`).
- Comandos: o espelho grava o comando como "rodando" já no começo. Na abertura, quem ficou "rodando" vira "desligado" (houve reinício) ou "fim" (o app só fechou e perdeu o fim). Os "desligados" aparecem no topo do painel "Comandos", em "Interrompidos pelo desligamento", com "Rodar de novo" (abre um terminal de comando na pasta original e roda o comando no bash; o registro novo entra como "rodando").
- "Religar sozinho": marca por comando (nos "Interrompidos" e em "Rodando agora"). Só os marcados voltam a rodar sozinhos depois do reinício, e só se `canAutoRestart` aceitar: sudo, rm, mv, dd, mkfs, kill, shells/eval/xargs, migration, deploy, push, drop, publish, reset, seed, apply, subcomando `$(...)`, redirecionamento que grava arquivo e comando com segredo trocado nunca religam (a marca fica desabilitada). Regras em `core-domain/features/task-tabs/domain/RestorePolicy.ts`.
- Containers: use `restart: unless-stopped` no compose; o Docker religa no boot sem o Bento.
- Desligar em Ferramentas ("Restaurar depois de reiniciar"): nada volta nem religa; a lista de interrompidos continua.
- Limites: comando digitado direto no terminal comum não passa pelo espelho; dele volta só a tela, nunca o processo. O fim de um comando rodado por "Rodar de novo" não é acompanhado (o registro fica "rodando" até a próxima abertura do app); se ele estava marcado e parou antes do desligamento, religa assim mesmo. Terminal de comando restaurado aparece com o título "comando".

## Claude parado em aba hibernada
- A cada 5 min, `ClaudeHibernation` olha as abas hibernadas (fora das views quentes: 6, ou 4 com menos de 3 GB disponíveis, ou 2 com menos de 1,5 GB). Claude rodando, sem spinner de trabalho no título do pane e sem atividade na sessão há 30 min ou mais: a sessão `<aba>_claude` é encerrada (com a árvore de processos, MCPs e navegador headless inclusos), os terminais de comando da aba fecham (a saída fica no histórico) e a aba é marcada em `<config do Bento>/claude-resume.json` (0600, pasta 0700; `BENTO_CLAUDE_RESUME_PATH` sobrescreve).
- Conversa de cada aba: o Bento abre o Claude com `--session-id <uuid>` e guarda o id em `<config do Bento>/claude-conversations.json` (0600; só o id, `BENTO_CLAUDE_CONVERSATIONS_PATH` sobrescreve). O hook `SessionStart` (e os do Bash) manda o `session_id` atual, então `/clear` troca o id guardado. Várias abas podem estar na mesma pasta, e o `--continue` pegaria a conversa mais recente da pasta, talvez de outra aba.
- Ao reabrir a aba, o Claude volta com `--resume <id da aba>`. Se a conversa não existir mais (conta trocada, conversa apagada), o terminal avisa e abre uma nova. Aba antiga sem id guardado ainda volta com `--continue`. A marca vale uma vez.
- Reinício do PC (o tmux some): toda aba cujo Claude foi aberto pelo Bento fica marcada em `claude-resume.json` (`linked`) e, ao abrir de novo, volta à conversa dela do mesmo jeito. ↺ e `/exit` continuam abrindo um Claude novo. A marca sai quando a aba é fechada (na passada de 5 min).
- Só metadados do tmux e a árvore de processos são lidos; nunca a saída do terminal (a única leitura da tela é a foto da seção acima, que fica só na máquina e nunca vai para o log).

## Memória e tempos no log
- Tela Recursos: a RAM de cada pasta tem a dica por parte (Claude e MCPs, navegador, terminais de comando e quantos são, terminal).
- Log de diagnóstico: marcas de tempo (`scope: timing`: app pronto, janela pronta, backend do Theia, view carregada, troca e criação de aba; só passo e ms) e, ao abrir e a cada 15 min, a memória disponível e quantas sessões tmux e terminais de comando existem. A tela de logs resume as marcas em "Tempos da sessão".

## MCPs compartilhados entre abas (avaliado, não feito)
Cada Claude sobe os próprios MCPs: os globais do usuário (`gitlab-*`, `aikido`), os do projeto (`playwright`, `serena`) e o `bento-browser`. O `playwright` do projeto sobe mesmo bloqueado por `--disallowedTools`, que nega as ferramentas mas não impede o processo.

Compartilhar exigiria duas coisas que esbarram nas regras:
- `--strict-mcp-config` com uma cópia das configs do usuário para arquivos do Bento. Essas configs trazem tokens (`~/.claude.json`), e copiar credencial viola R18 (credencial não trafega nem vai para outro arquivo) e o espírito de R19 (nada fora do Bento muda, `~/.claude*` intocado).
- Um multiplexador de MCP stdio (um processo atendendo vários Claudes), que nem todo servidor aguenta (estado por sessão).

O que já reduz sem mexer em credenciais: o `bento-browser` virou um processo por aba (sem npx), Claude parado de aba hibernada é encerrado, e fechar a aba mata a árvore inteira. Se quiser ir além, a decisão é sua: por exemplo, desligar MCPs pesados no `.mcp.json` do projeto, ou aceitar um `--strict-mcp-config` que só leve os MCPs sem token.

## Testes (sem janela)
- `TaskTabUseCases.spec.ts`: aba nova não chama `provision`; fechar a aba encerra `<aba>` e `<aba>_claude`; limpeza de órfãs na abertura.
- `TabHandoffUseCases.spec.ts` (`create_worktree` e `open_tab`), `GitTabWorktreeAdapter.spec.ts` (git real: links, `.env`, exclude, desfazer), `TabTools.spec.ts`, `buildTabHandoff.spec.ts`, FF-42; `RenameTaskUseCase.spec.ts`, `GitCliBranchRenameAdapter.spec.ts` e `SparseCheckout.spec.ts` (git real), FF-72.
- `TmuxCliSessionAdapter.spec.ts`: tmux real em socket temporário; processo com `nohup` morre junto com a sessão.
- `processTree.spec.ts`, `IdleClaudePolicy.spec.ts`, `ClaudeHibernation.spec.ts` (retomada com `--resume` da aba e o `--continue` de aba antiga), `ClaudeConversations.spec.ts`.
- `RestorePolicy.spec.ts`, `RestoreAfterRebootUseCase.spec.ts`, `SessionSnapshots.spec.ts` (tmux real: grava a foto, mata o servidor do socket de teste e a tela volta), `CommandRerun.spec.ts`, FF-41.
- `TabSessions.spec.ts`, `ReapOrphanSessionsUseCase.spec.ts` e `CommandMirror.matrix.spec.ts` (limite de 10 terminais), `CommandHistory.spec.ts` (limites, segredos, apagar ao fechar e na abertura).
- Navegador: ver `navegador-integrado.md`.
