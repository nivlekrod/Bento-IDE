# Terminal próprio no lugar do tmux (caminho para o Windows)

Pesquisa e plano. Nada foi implementado nem testado no Windows. Data: 23/12/2026. Medições feitas com o app anterior ao commit 6f6114b.

## 1. O que precisa fazer

O Bento cria uma sessão tmux com um painel só (a pessoa pode dividir a do terminal comum): criar (pasta, ambiente, comando), saber se existe, listar, encerrar com a árvore de processos, reconectar a tela, ler PID, morte, título e última atividade, e manter a saída depois que o comando acaba.

Desde 6f6114b há também a foto das telas (`capture-pane`, a cada 15 min e ao fechar o app, em `SessionSnapshots`), reexibida depois de reiniciar o PC (`replayFile`). No serviço próprio isso sai do mesmo instantâneo do xterm headless, e é requisito das fases 3 e 4.

`TerminalSessionGateway` e `AgentSessionProbe` cobrem parte disso. Chamam o tmux por fora delas: os dois `attach-session` da extensão Theia, o `TmuxSessionResolver` o `ProcTabMemoryAdapter` e o `SessionSnapshots`.

## 2. Memória hoje (medida na máquina de desenvolvimento)

PSS + swap, com 88 sessões (11 Claude, 11 terminais, 66 de comando, 37 delas já terminadas):

- Theia (14 processos): 1,6 GB
- Electron e demais processos do Bento (15): 1,4 GB
- Claude (12): 1,2 GB
- Servidores MCP (37): 0,8 GB
- tmux: servidor 243 MB, 72 clientes attach 52 MB
- 24 shells `fish -l` sobrando em terminais de comando: 36 MB. São de sessões criadas antes do commit 646c849, que já corrige.

O tmux é perto de 5% do total. Trocar o tmux serve para o Windows, não é uma grande economia de memória.

Os valores variam com o uso. O histórico real nos painéis era pequeno: no máximo 300 linhas, 6,7 MB somados.

### Tela guardada com `@xterm/headless` (medido à parte)

160 colunas, 45 linhas, linhas sintéticas de cerca de 80 caracteres, Node 24. TUI real pode dar outro número.

- Node vazio: 45 MB de RSS
- 1.000 linhas: +3 MB, serializar 15 ms
- 5.000 linhas: +9 MB, serializar 44 ms, 0,4 MB
- 50.000 linhas: +84 MB, serializar 355 ms, 4,4 MB

## 3. Projetos parecidos

- [devrealm, PR #8](https://github.com/adexh/devrealm/pull/8): o mais próximo. App Electron, serviço separado, `node-pty` + xterm headless. Os erros que acharam estão na seção 5.
- [vscode-persistent-terminal-sessions](https://github.com/pwwang/vscode-persistent-terminal-sessions): mesma receita, com *named pipe* no Windows. Projeto pequeno (v0.1.0).
- [VS Code](https://code.visualstudio.com/docs/terminal/advanced): processo separado para os PTYs e tela restaurada com xterm headless. Avisa que o ConPTY às vezes reimprime a tela.
- [orca, PR #52254](https://github.com/stablyai/orca/pull/52254): corrige o xterm headless para compactar o histórico (83% menos num teste do autor).
- [operonapp](https://www.operonapp.dev/blog/persistent-terminal-daemon): artigo sobre o mesmo desenho; o código de exemplo é só um esboço.
- [psmux](https://github.com/psmux/psmux): "tmux para Windows" em Rust. Não confirmei `-S`, `session_activity` nem `remain-on-exit-format`.

Não achei artigo no Medium nem resposta no Stack Overflow que trate o caso inteiro. O útil está em issues e PRs.

## 4. Desenho

- **Serviço (`bento-mux`)**: um por usuário, dono dos PTYs (`node-pty`), com um xterm headless por sessão interativa.
- **Protocolo**: socket Unix ou *named pipe*, com versão no aperto de mão e token.
- **Sem processo cliente por terminal**: o backend do Theia fala direto com o serviço. Um cliente `attach` em Node por terminal custaria dezenas de MB cada (hoje são 72 clientes tmux, 52 MB no total).
- **Comandos do Claude sem PTY**: são só leitura de um arquivo. Viram um terminal virtual no Theia, sem shell, `tail` nem `sleep 0.2`. Eram 66 das 88 sessões. Continuam listados como sessões.
- **Porta única**: o `TmuxCliSessionAdapter` e o adaptador novo atrás da mesma interface, escolhidos por configuração.

O que depende disso em MCPs, abas e workspaces, e o que não pode regredir, está em `PLANO-dependencias-sem-regressao.md`.

Atualizar e reiniciar o Bento sem perder sessões, conversa nem o ↺ laranja (como funciona desde a v0.1.45) está em `PLANO-terminal-atualizacao-sem-regressao.md`.

### Persistência

O que sobrevive a cada evento, as lacunas e os critérios de aceite estão em `PLANO-persistencia-sessoes.md`. Ele é requisito das fases 3 a 5.

## 5. Problemas previstos e como contornar

### Windows
- `node-pty` vaza um `conhost.exe` por terminal que sai sozinho ([#965](https://github.com/microsoft/node-pty/issues/965), aberto). Contorno relatado: `useConptyDll: true`, ou encerrar o `conhost` filho pelo PID.
- `node-pty` vaza uma thread, cerca de 12 MB, no mesmo caso ([#1025](https://github.com/microsoft/node-pty/issues/1025), aberto). Contorno: descartar o worker no `onExit` (usa campo privado, precisa de teste que quebre na atualização).
- Processo rodando na pasta do app trava o instalador ([electron-builder #10454](https://github.com/electron-userland/electron-builder/issues/10454) é um caso, já corrigido lá). Contorno: o serviço roda de uma cópia versionada na pasta de dados.
- Tela reimpressa e cintilação com ConPTY. Testar o Claude redimensionando e reconectando.
- Permissão do *named pipe*: o padrão do Windows pode deixar outros usuários lerem (não verifiquei nesta pesquisa). Exigir token de um arquivo no perfil do usuário.
- Sem `/proc` e `ps`: o espelho precisa de outro jeito de achar o arquivo de saída. É o ponto mais incerto.

### Linux
- O AppImage é montado em pasta temporária. O serviço também deve rodar da cópia na pasta de dados (testar).

### Serviço (vistos no devrealm)
- Reconexão com tela em branco: o instantâneo chegou antes do receptor. Registrar o receptor antes de pedir.
- Terminal congelado para sempre: o controle de fluxo contava saída sem ninguém conectado. Sem cliente, não pausar.
- Contagem em UTF-16 de um lado e bytes do outro. Definir uma unidade no protocolo.
- O serviço herdou um token do ambiente e passou a todos os shells. Cada sessão recebe o ambiente na criação.
- Serviço antigo continuou rodando depois da atualização. Versão no protocolo; o app novo fala a versão anterior até o serviço esvaziar.
- Socket apagado na abertura sem checar se havia alguém. Conectar antes de apagar.

### Tela e desempenho
- [`addon-serialize`](https://github.com/xtermjs/xterm.js/tree/master/addons/addon-serialize) é experimental. Modos como mouse podem não voltar. Testar; alternativa a avaliar: redimensionar ao reconectar para o Claude redesenhar.
- O xterm [descarta dados acima de 50 MB de fila](https://xtermjs.org/docs/guides/flowcontrol/). Pausar o PTY em 100 mil caracteres pendentes e retomar em 10 mil.
- Serializar é síncrono e trava o serviço. Limitar as linhas do instantâneo.

### Queda
- Se o serviço cai, caem todas as sessões. Manter o serviço mínimo (sem regra de negócio), reiniciar sozinho e retomar o Claude com o `--resume` que já existe.
- Duas instâncias subindo juntas: quem não conseguir o socket sai.

## 6. Orçamento de memória

- Histórico padrão de 5.000 linhas (hoje a configuração pessoal pede 50.000), ajustável.
- Tela guardada só para Claude e terminal comum.
- Sessão terminada: guardar o texto final e descartar o emulador.
- Manter a hibernação do Claude ocioso.
- Meta: com 22 sessões interativas, serviço abaixo de 250 MB, o que o tmux usa hoje. Pela medição, 45 + 22 × 9 = cerca de 240 MB no pior caso.

Onde há mais a ganhar, fora deste plano: processos do Theia, do Electron e dos MCPs (ver `docs/ciclo-de-vida-das-abas.md`).

## 7. Fases

1. **Protótipo no Windows** (decide o resto): Claude num ConPTY, fechar o app, reconectar, atualizar o app com o serviço vivo. 50 aberturas e saídas sem `conhost` sobrando.
2. **Espelho de comandos sem tmux** (Linux): etapas 2A a 2C em `PLANO-testes-linux.md`.
3. **Serviço no Linux**, com tmux como reserva: etapas 3A a 3D no mesmo arquivo.
4. **Windows**: `/proc`, `ps`, scripts `sh`, caminhos, instalador e atualização.
5. **Remover o tmux** depois de um período de uso real.

Se a fase 1 falhar, avaliar psmux ou WSL2.

## 8. Decisões

- **Serviço em Node** (decidido em 23/12/2026): reusa `node-pty` e xterm, com o mesmo comportamento de tela do Theia. O protocolo fica independente, para trocar por Rust se vazamentos ou memória incomodarem.
- **Pontos em aberto** não impedem o avanço por enquanto: divisão de tela e janelas no terminal comum, e os bugs de variáveis e caminhos (ver `PLANO-dependencias-sem-regressao.md`). Os bugs continuam precisando de correção antes de o gabarito da etapa 2A registrar ambiente.
- **Entrega por PR** (só para este trabalho): a implementação fica numa branch e entra na `main` por um pull request. Sem push direto na `main` e sem tag até o merge.
