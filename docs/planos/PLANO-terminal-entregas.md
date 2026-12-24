# Terminal próprio: ondas de entrega

Complemento do `PLANO-terminal-proprio.md`. Diz em que ordem publicar, como validar cada onda e como voltar atrás. Os casos de teste continuam em `PLANO-testes-linux.md`, `PLANO-persistencia-sessoes.md` e `PLANO-dependencias-sem-regressao.md`.

## 1. Regras de todas as ondas

- Cada onda é um PR próprio para a `main`, pequeno o bastante para ser revisado e revertido sozinho.
- O merge com mudança de código publica uma versão sozinho. Por isso, todo caminho novo entra **desligado**, atrás de uma chave.
- Duas chaves separadas: **espelho sem tmux** e **serviço próprio**. Desligar uma não mexe na outra.
- O tmux continua o padrão até a onda 7. Sessão que nasceu nele fica nele.
- Voltar atrás é desligar a chave, sem apagar nada. Se o defeito for no caminho antigo, um PR de reversão publica a versão seguinte.
- A onda seguinte só começa quando a anterior cumpre o "sai quando".
- Perda de arquivo, de sessão ou segredo exposto bloqueia a publicação.
- Todo defeito achado no uso real vira teste antes de a onda ser dada como pronta.

## 2. Ondas

### Onda 0: base e correções
- **Entrega:** conferir na `main` a correção de `BENTO_TAB_INDEX` e `BENTO_PORT_OFFSET`; corrigir as portas repetidas entre projetos e os caminhos do AppImage nos terminais.
- **Muda para a pessoa:** sim, são correções. Sessões já abertas só mudam ao serem recriadas.
- **Valida:** casos da seção 5 de `PLANO-testes-linux.md`.
- **Sai quando:** duas abas de projetos diferentes têm variáveis e portas próprias no app instalado.

### Onda 1: protótipo no Windows
Descartável, fora do app. Nada é publicado. Ambientes em `PLANO-terminal-windows-testes.md`.
- **1a, CI:** job `windows-latest` que instala as dependências e abre um ConPTY. **Sai quando:** passa três vezes seguidas.
- **1b, terminal:** 200 aberturas e saídas; encerrar duas vezes; árvore com MCP. **Sai quando:** não sobra `conhost`, o processo não cai e a memória não cresce.
- **1c, VM:** Claude real no ConPTY, `npx` de MCP, hooks, fechar e reconectar, janelas piscando. **Sai quando:** cada problema da lista está anotado como reproduzido ou não.
- **1d, segurança e arquivos:** outro usuário lendo o named pipe; apagar worktree com junction. **Sai quando:** há contorno testado para os dois.
- **Sai a onda quando:** há decisão escrita: seguir com o serviço, ou avaliar psmux ou WSL2.
- **Parar se:** o ConPTY não se mantiver estável com os contornos.

### Onda 2: gabarito e contrato (só testes)
- **Entrega:** o texto de tela de cada caso da seção 3, gravado com o tmux real; suíte única do `TerminalSessionGateway` e da sondagem; testes que faltam (resolvedor e backend do Theia, encerramento da árvore `sh` → `claude` → MCP, espelho contra limite, limpeza e numeração).
- **Muda para a pessoa:** nada.
- **Sai quando:** tudo verde no CI, no tmux 3.2 e no da máquina, três execuções seguidas sem falha intermitente.
- **Antes de começar:** revisar o que o histórico de comandos publicado na v0.1.40 mudou no espelho.

### Onda 3: espelho de comandos sem tmux
- **3a:** terminal virtual no Theia, chave desligada. **Sai quando:** a tela é igual ao gabarito em todos os casos.
- **3b:** chave ligada só na sua máquina. **Sai quando:** uma semana de uso real sem diferença.
- **3c:** ligado por padrão, com a chave para voltar. **Sai quando:** mais uma semana sem precisar desligar.
- **Volta:** desligar a chave; os terminais novos voltam ao tmux.

### Onda 4: serviço próprio, ainda sem uso
- **4a:** `bento-mux` com protocolo, token e versão, sem nada no app apontando para ele. **Sai quando:** passa a suíte da onda 2 sem exceções.
- **4b:** persistência e falhas (instantâneo em disco, identificador de boot, serviço morto ou de versão antiga). **Sai quando:** passam os critérios de `PLANO-persistencia-sessoes.md` e a carga de 90 sessões por 8 horas fica dentro das metas.
- **Antes de começar:** decidir o que fazer com divisão de tela, janelas e modo de cópia no terminal comum, que o serviço simples perde.

### Onda 5: serviço em uso, por tipo de sessão
Só sessão nova nasce no serviço. Se ele não responder, ela vai para o tmux, com aviso.

- **5a:** terminal comum, em um projeto escolhido por você.
- **5b:** terminal comum em todos os projetos.
- **5c:** Claude. É o de maior risco: árvore de processos, `--resume`, MCPs, hibernação e Central de Agentes.

Cada passo **sai quando** completa uma semana de uso real e o roteiro da seção 3 passa.

### Onda 6: Windows
O Linux continua verde em cada passo. O CI de Windows passa a ser obrigatório a partir da 6a.
- **6a, base:** processos, sinais, caminhos e permissões atrás de interfaces, sem mudar o Linux. **Sai quando:** a suíte de unidade passa nos dois sistemas.
- **6b, git e arquivos:** worktrees, junctions, caminhos longos. **Sai quando:** a pasta original sobrevive a todos os testes de remoção.
- **6c, terminal:** serviço com named pipe e token. **Sai quando:** passa o mesmo contrato do Linux e a carga de 8 horas.
- **6d, Claude e MCPs:** `npx`, hooks, espelho sem `/proc`, contas. **Sai quando:** o roteiro da seção 3 passa na VM.
- **6e, instalador e atualização:** instalar, atualizar com sessões vivas, desinstalar. **Sai quando:** três atualizações seguidas na VM sem falha.
- **6f, teste com pessoas:** versão marcada como prévia, fora da atualização automática, em máquina real. **Sai quando:** duas semanas sem perda de sessão nem de arquivo.
- **6g, publicação geral.**

### Onda 7: remover o tmux do Linux
- **Entrega:** apagar o adaptador, as chaves e a dependência.
- **Sai quando:** um mês com o serviço como padrão, sem uso da reserva.
- **Atenção:** é a única onda sem volta por chave.

## 3. Roteiro de validação no app instalado

Rodar ao fim de cada onda que muda o app (0, 3, 5, 6 e 7):

1. Abrir duas abas, em projetos diferentes, com Claude e terminal comum.
2. Pedir ao Claude um comando longo e conferir a tela ao vivo.
3. Trocar de aba e voltar: nada recarrega nem se perde.
4. Fechar e abrir o Bento: mesmas sessões, mesma tela.
5. Atualizar o app com sessões vivas.
6. Deixar a aba hibernar e voltar.
7. Reiniciar o PC: telas restauradas e conversa retomada, sem duplicar.
8. Fechar uma aba: não sobra processo nem arquivo.

## 4. A decidir

- Onde testar Windows: liberar disco para a VM, e quem usa uma máquina real na 6f.
- Assinatura de código para o instalador.
- Um PR por onda (proposto aqui) ou um PR único no fim. Um PR único não permite publicar aos poucos.
- Se a onda 1 pode esperar. Se o Windows não for urgente, as ondas 2 e 3 valem sozinhas.
- O que o terminal comum pode perder sem o tmux (antes da onda 4).
