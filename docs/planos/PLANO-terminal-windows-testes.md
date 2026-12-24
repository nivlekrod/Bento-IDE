# Testar Windows a partir do Linux, e problemas já relatados

Base para revisar `PLANO-terminal-entregas.md`. Pesquisa de 24/12/2026. Nada aqui foi testado no Windows; os relatos são de issues e fóruns, e cada um precisa ser reproduzido antes de virar certeza.

## 1. Onde testar

### A. CI do GitHub com `windows-latest` (todo PR)
- Roda Windows real, sem usar a sua máquina. Gratuito se o repositório for público (conferir).
- Serve para: unidade, integração com `node-pty`/ConPTY, named pipe, git worktree, junction, empacotar o instalador.
- Não serve para: aparência, teclado real, antivírus de usuário, reinício do PC, atualização pela interface.
- É Windows Server, não o Windows 11. Não achei confirmação de como o ConPTY se comporta lá sem tela: validar com um teste mínimo de spawn.
- O primeiro passo é ver se as dependências nativas compilam no runner. Não trocar `node-pty` por um substituto para o CI passar.

### B. VM de Windows 11 no Linux (fim de onda)
- Opções: [dockur/windows](https://github.com/dockur/windows) (usa o Docker que você já tem, com `/dev/kvm`; pasta `/shared` para passar o instalador e `/oem/install.bat` para preparar a máquina) ou [quickemu](https://github.com/quickemu-project/quickemu) (baixa a ISO e monta a VM).
- Sua máquina: KVM disponível, 12 threads, 15 GB de RAM (4,7 GB livres na medição) e **29 GB livres em disco**. Está apertado: liberar uns 40 GB ou usar outro disco, e fechar abas antes de ligar a VM.
- Ligar o OpenSSH na VM para rodar o roteiro por script. Guardar um snapshot limpo e voltar a ele a cada rodada (com quickemu; no dockur, copiar o disco).
- Conferir a licença do Windows usado para teste (a Microsoft tem versão de avaliação).

### C. Máquina Windows de verdade (antes de publicar)
- Pelo menos uma pessoa usando, com o antivírus e o perfil dela. Cobre o que a VM não cobre: suspensão, várias telas, Smart App Control, nome de usuário com acento e espaço.

### D. Wine: não usar
- O ConPTY no Wine é relatado como [incompleto](https://list.winehq.org/archives/list/wine-bugs@list.winehq.org/thread/DDED7DPDLQTIP6OSM6QL4PEUHTITLIIJ/). Um teste verde ou vermelho ali não diz nada sobre o Windows.

### O que dá para validar só no Linux
- Contrato do terminal igual para tmux e serviço, com o sistema operacional isolado atrás de interfaces.
- Falhas forçadas: matar serviço, app e Theia no meio de uma saída.
- Regras de caminho com separador `\`, letra de unidade, espaço e acento, em teste de unidade.
- Carga e vazamento (90 sessões por 8 horas).

## 2. Problemas relatados, o que fazer e como testar

### Terminal (`node-pty`, ConPTY)
- [`conhost` que sobra](https://github.com/microsoft/node-pty/issues/965) quando o shell sai sozinho. Há relato de centenas acumulados. **Teste:** 200 ciclos, contar `conhost.exe`.
- [Thread que vaza](https://github.com/microsoft/node-pty/issues/1025) no mesmo caso. **Teste:** memória e handles do serviço depois dos ciclos.
- [`kill()` duas vezes derruba o processo](https://github.com/microsoft/node-pty/issues/983). No serviço, isso mataria todas as sessões. **Fazer:** encerrar uma vez só. **Teste:** encerrar em paralelo e depois da saída.
- [Ordem de encerramento](https://github.com/ryanthabot/codeden/issues/292): um relato diz que matar a árvore antes do `pty.kill()` deixa o `conhost` vivo. **Fazer:** fechar o PTY primeiro e depois conferir a árvore (MCPs).

### Claude Code no Windows
- Cintilação e redesenho em [Windows Terminal e VS Code](https://github.com/anthropics/claude-code/issues/18084) ([issue principal](https://github.com/anthropics/claude-code/issues/1913)).
- [Janela de console piscando](https://github.com/anthropics/claude-code/issues/82975) a cada comando e [em hooks e MCPs](https://github.com/anthropics/claude-code/issues/66540).
- [MCP com `npx` falha](https://github.com/anthropics/claude-code/issues/58510) (`spawn npx ENOENT`); o contorno é `cmd /c`. Vale para o `bento-browser`.
- **Fazer:** medir com o CLI da versão do dia; o Bento avisa quando hook ou MCP não sobe (R55). **Teste:** roteiro com Claude real na VM.

### Tela guardada (xterm)
- [Caracteres largos corrompidos no replay](https://community.fly.io/t/sprites-exec-websocket-u-fffd-placeholders-in-replay-buffer-corrupt-cjk-wide-characters/27350).
- No Windows o xterm não refaz a quebra de linha como no Linux (opção `windowsPty`).
- **Teste:** emoji, caracteres largos, tela alternativa e redimensionar antes de reconectar.

### Comunicação com o serviço
- O padrão do named pipe [dá leitura a outros usuários](https://learn.microsoft.com/en-ie/Windows/Win32/ipc/named-pipe-security-and-access-rights), e o Node [não deixa definir a permissão](https://github.com/nodejs/node/issues/47086).
- **Fazer:** nada sai do serviço antes do token; decidir se precisa de módulo nativo. **Teste:** segundo usuário na VM tentando ler.
- `chmod 0600` não protege no Windows: revisar token, cofre de contas, sessões salvas e histórico.

### Git worktree (risco de perder arquivos)
- O Bento cria **junction** no Windows para `node_modules` e pastas compartilhadas, e remove worktree com `git worktree remove --force`.
- Há [um relato](https://claudeissues.com/issue/84162-bug-worktree-cleanup-is-unsafe-on-windows-git-worktree-remove-force-destroys-ntf) de que esse comando entra na junction e **apaga o conteúdo da pasta original**. É um relato só, não confirmado.
- **Fazer:** remover as junctions antes de apagar a worktree. **Teste (bloqueia o lançamento):** criar, compartilhar, fechar a aba e conferir que a pasta original está intacta.
- [Arquivo em uso impede apagar](https://claudeissues.com/issue/41740-worktree-removal-fails-file-locks-prevent-cleanup-on-windows) e [caminho longo](https://gitforwindows.org/git-cannot-create-a-file-or-directory-with-a-long-path) falha sem `core.longpaths`.

### Instalar e atualizar
- [Processo filho vivo trava a atualização](https://forum.cursor.com/t/auto-update-fails-and-bricks-the-install-when-an-orphaned-child-mcp-process-locks-the-install-directory-windows/167155) e pode deixar o app sem abrir.
- **Fazer:** o serviço e os MCPs rodam de cópia fora da pasta de instalação. **Teste:** instalar, abrir sessões, atualizar, na VM.
- [Smart App Control bloqueando `conpty.node`](https://discuss.ai.google.dev/t/antigravity-ide-2-6-0-terminal-blocked-by-windows-smart-app-control-conpty-node/196871) sem assinatura: decidir sobre assinatura de código.
- Antivírus deixa a abertura lenta: medir com o Defender ligado.

### Docker e portas
- O Windows [reserva faixas de porta](https://docs.docker.com/desktop/troubleshoot-and-support/troubleshoot/topics/) (`netsh int ipv4 show excludedportrange protocol=tcp`), o que afeta o `BENTO_PORT_OFFSET`. **Fazer:** testar se a porta está livre, não só calcular.
- Pasta montada do disco do Windows é lenta no [WSL2](https://docs.docker.com/desktop/features/wsl/best-practices/).

## 3. Onde o código hoje presume Linux

O porte é maior que o terminal. Encontrado por busca no código, sem revisão arquivo a arquivo:
- `/proc`: memória por aba e ganchos do histórico.
- `sh`, `bash` e `/bin`: criação de sessões, hooks, git, login de conta.
- Sinais (`SIGTERM`, `SIGHUP`, grupo de processos): encerramento de Claude, Theia e navegador.
- Sockets Unix: tmux, proxy do navegador, espelho.
- Caminhos `HOME` e `XDG`: binário do Claude, Chromium, ffmpeg.
- Só existe alvo `AppImage` no `electron-builder.yml`.
