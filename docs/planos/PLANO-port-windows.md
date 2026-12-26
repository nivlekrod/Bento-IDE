# Port nativo para Windows 10/11 x64

Aprovado em 24/12/2026. Sem WSL, Cygwin, MSYS2 nem `tmux`. O Linux continua como está (`tmux`, AppImage). Branch: `feat/windows-port`.

## 1. O que foi medido (Windows 11, 24/12/2026)

- `git worktree remove --force` atravessa a junction e apaga o conteúdo da pasta original (3 itens viraram 0, git 2.53). `unlink` da junction antes preserva o alvo. `fs.rm` recursivo e `git clean -ffdx` não atravessaram.
- Symlink de arquivo: `EPERM` sem privilégio. Hardlink funciona no mesmo volume.
- `rename` por cima de arquivo aberto: `EPERM`. Arquivo apagado e ainda aberto tem `nlink` 0, como no Linux.
- Antes do port: build e typecheck quebrados (`SessionTimings.tsx` e `sessionTimings.ts` viram o mesmo nome), 137 testes unitários e 8 de fitness falhando.
- `node-pty` 1.2.0-beta.12 já vem com o Theia, com binário N-API pronto: carrega no Node e no Electron 35 sem recompilar. `useConpty` é ignorado nessa versão (ConPTY é sempre usado).
- Serviço destacado (`detached`, `windowsHide`) com ConPTY sobrevive a quem o criou, responde por named pipe, e `kill()` leva o shell e o neto.
- ConPTY do Windows: shell que sai sozinho deixa um `conhost.exe` (25 em 50 ciclos, só nas saídas naturais); com `kill()`, nenhum. A `conpty.dll` do pacote não deixa sobra, mas demora cerca de 3 s para avisar a saída.
- Hook de PowerShell (`-NoExit -EncodedCommand`, `PSConsoleHostReadLine` + `prompt`): comando, pasta, código de saída e acentos corretos no 7 e no 5.1, sem tocar no perfil.
- Claude Code no Windows: saída dos comandos em `%TEMP%\claude\<hash>\<sessão>\tasks\<id>.output`; o caminho não aparece na linha de comando do shell.

## 2. Regras do port

- `core-domain` não sabe em que sistema roda: a regra de caminho olha o formato (`C:\`, `\\servidor`) e é testável nos dois.
- `process.platform` só em `main/platform/` e `main/bootstrap/`. Adaptador recebe o que precisa pronto. → fitness
- Caminho nativo para o disco; chave canônica (`/`, letra maiúscula, sem diferença de caixa) para comparar, diff, cache e MCP.
- Junction ou symlink sai por `lstat` + `unlink`, nunca por remoção recursiva.
- Todo processo de fundo com `windowsHide: true`. Sem `wmic`.
- Teste que não roda no Windows diz o motivo (`linuxOnly` ou `windowsPending`); a lista de pendentes só diminui. → fitness

## 3. Terminal: serviço externo

```
Tela do Theia ─ WebSocket ─ backend do Theia ─┐
Electron main ─ BrokerSessionAdapter ─────────┴─ \\.\pipe\bento-pty-<hash>
                                                        │ token + versão
                                             bento-mux (Node, destacado)
                                              ├ aba      ConPTY → pwsh + hook
                                              ├ _claude  ConPTY → claude.exe → shell
                                              └ _cmdN    sem PTY, lê o arquivo de saída
```

1. O app tenta o pipe; sem resposta, sobe o serviço e apresenta o token.
2. `create` é idempotente pelo nome; `attach` devolve a tela e depois o fluxo.
3. Fechar o app não mata sessão. Falha de conexão nunca vira "lista vazia".
4. Reinício do PC é visto pelo identificador de boot; aí o serviço restaura das fotos.

Dentro do app seria menos código, mas fechar ou atualizar o Bento mataria os Claudes (`PLANO-terminal-proprio.md`, `PLANO-persistencia-sessoes.md`). O serviço roda de uma cópia na pasta de dados para não travar o instalador.

A porta `TerminalSessionGateway` recebe `command` como descrição estruturada (`SessionCommand`: programa, argumentos, alternativa; no fim a sessão continua num shell), e cada adaptador traduz. No Linux o script gerado saiu idêntico ao anterior (1024 combinações comparadas). Desde o M4, espelho (`follow`), "Rodar de novo" (`rerun`) e histórico também são descritos assim; roteiro de `sh` só dentro do adaptador do tmux (FF-87).

## 4. Marcos

### M1. Fundação
`.gitattributes`, colisão de nome, scripts npm, pastas de dados, caminhos no domínio, guarda de caminhos, git único, job de testes em `windows-latest`.
Pronto: `yarn check:all` e `yarn build` verdes no Windows, com cada teste pulado listado com motivo.

### M2. Git, worktrees, junctions e revisão
Remoção segura (`WorktreeRemover`, já entregue com o M1 porque o CI precisou dela), hardlink para arquivo compartilhado, CRLF, acentos, origem de arquivo. Adiantado do M5: achar Chrome, Edge e Chromium do Playwright no Windows e encerrar o navegador com os filhos (`ProcessTrees`), para os testes de navegador rodarem já.
Pronto: teste com junction real prova o alvo intacto em todos os caminhos de remoção.

### M3. Claude, cofre, MCP e processos
Localizador do Claude, login, Theia pelo `ProcessTrees`, hooks sem shell, comando estruturado, cofre depois do `whenReady`, `EACCES` nas portas.
Pronto: nenhum `spawn` dá `EINVAL`, matar o pai leva os netos, script do Linux idêntico.

Como ficou:
- Hook do espelho: `curl.exe` do Windows na forma sem shell (`args`, Claude Code 2.1.139+), com uma segunda leitura de arquivo que garante saída 0 com o Bento fechado (cerca de 35 ms). O tipo `http` ficou de fora: mostra erro na conversa quando o Bento está fechado e levaria o token na configuração.
- Hook dos arquivos tocados: PowerShell em segundo plano (`async`), embutido no comando, sem arquivo `.ps1` que uma política de execução barraria.
- Pedido do chat maior que a linha de comando do Windows (32 mil caracteres) vai pela entrada padrão.
- Provado com o Claude Code 2.1.358 de verdade, dentro do Bento e com respostas simuladas (sem conta nem custo), em 26/12/2026: espelho de comandos, edição com CRLF, Modificados, MCP do IDE e do navegador, `open_tab` com worktree, e trabalho que continua com o Bento fechado.

### M4. Terminal e espelho de comandos
`bento-mux`, adaptadores, Theia, hooks de PowerShell, `@xterm/headless`.
Pronto: a mesma suíte de contrato passa em `tmux` e no serviço; 50 aberturas sem `conhost` sobrando; sessões sobrevivem ao app.

Como ficou:
- Serviço em `features/session-service` (R82), com serializador de tela próprio: o `@xterm/addon-serialize` não foi preciso.
- O Theia lê a sessão direto do serviço, sem abrir programa; o frontend pede o mesmo `tmux attach` nos dois sistemas e o backend da extensão decide.
- Comando do Claude é ligado ao arquivo de saída pela linha de comando de quem o grava, achado pelo Restart Manager do Windows. Na ferramenta PowerShell a linha não traz o comando: só casa quando há um único à espera.
- O `conhost` que o Windows deixa para trás na saída natural é encerrado pela hora em que o console abriu; o `conpty.dll` não foi preciso.
- Linha de comando do Claude medida em cerca de 8,6 mil caracteres, e abaixo do limite com o maior pedido inicial (teste): `--settings` por arquivo não foi preciso.
- `FORCE_COLOR` ficou de fora: os programas já veem um terminal de verdade, e a variável poria códigos de cor no que o Claude lê. Vai `COLORTERM=truecolor`.
- Quando a versão do protocolo mudar, o serviço antigo aberto precisa ser trocado (M5, junto com o instalador).

### M5. Navegador, Docker, pacote e CI
Memória e disco por aba, volumes do Docker, NSIS e Portable, ícone, `latest.yml`, release conjunta.
Pronto: instalar, atualizar e desinstalar sem matar sessões; AppImage continua saindo igual.

Como ficou:
- O instalador do electron-builder encerra todo programa aberto da pasta dele. O que vive mais que o app roda de uma cópia em `%LOCALAPPDATA%\bento\runtime\<versão>` (R83).
- Serviço de outra versão do protocolo é encerrado e trocado na próxima abertura; as abas voltam das fotos.
- `node-pty` vai por `win.extraResources`, e não por `asarUnpack`: o electron-builder não tira do asar o que está fora de `packages/desktop-shell`. O resultado é o mesmo, e o AppImage não o leva.
- Portable usa o mesmo ↺ laranja (R75), que abre a página de download.
- Caminho de volume do Docker é traduzido uma vez, na leitura (`hostPathOf`), e só em projeto do Windows. `DOCKER_HOST` e o pipe ficam por conta do `docker` do sistema.
- Memória por `Win32_Process` e disco por `robocopy` em modo de lista, que não segue junction.
- `yarn ci:verify-installer` prova no CI o "Pronto" acima, sem janela.
- Teste com janela (25/12/2026, Windows 11): terminal, editor, revisão com CRLF, navegador, Recursos, Quadro, fechar e reabrir funcionam. Corrigido: segundo Portable apagava a pasta do primeiro; terminal nascia mais largo que a área (medido com a fonte reserva); aba nova do "+" perdia o foco para a anterior; o CLI não dizia por que não abriu.

### Fase 3. Casos de borda e validação da release
Cada teste nasceu no marco dele; aqui entrou o que faltava, quase tudo sobre arquivo ou pasta presos por outro programa.

Como ficou (cada item com teste que segura o arquivo de verdade, `holdFile` e `runInside` em `tests/support`):
- Preso por um instante valia como vazio, e a gravação seguinte apagava o que havia: histórico de comandos da aba, ajustes de Ferramentas, recusas de skills, marcas de versão do Claude, índice da memória e `info/exclude`. Agora espera (0,7 s) e, se não der, falha sem apagar (`shared/heldFiles`).
- Segredo do MCP preso virava segredo novo (os tokens das abas abertas deixavam de valer), e o do serviço de sessões virava "nenhuma sessão aberta".
- Worktree com programa ainda dentro: o git a esquecia e deixava a pasta para trás. O Bento espera até 5 s e termina; se não der, diz qual pasta ficou.
- Cópia do runtime lida pelo antivírus logo ao nascer: espera em vez de rodar da pasta que o instalador encerra.
- Aceitar e rejeitar na Revisão tratavam `[id]` no nome como padrão e mexiam no arquivo vizinho (nos dois sistemas).
- Terminal em pasta apagada, ou com mais de 258 letras, sumia sem aviso: abre na pasta da pessoa e diz por quê, como o tmux.
- Navegador parando enquanto o Windows ainda segura o perfil: o estado ficava "ligado", e um pedido no meio abria outro Chromium na pasta que a parada ainda apagava. Agora o pedido espera, e perfil preso não impede de parar (nos dois sistemas).
- Recursos: container que sumia no meio da leitura esvaziava a lista inteira (nos dois sistemas).
- Release: `yarn ci:verify-installer` atualiza pelo próprio electron-updater (acha a versão no `latest.yml`, baixa, confere o sha512 e chama o instalador), servindo o pacote em 127.0.0.1.

## 5. Decisões

- A `main` avança a cada marco com CI verde (R24); quem usa Linux recebe os refactors aos poucos.
- As versões saem do fork `nivlekrod/Bento-IDE`, e o app instalado procura lá (R75, FF-93).
- Portable só avisa que há versão nova: o electron-updater cobre apenas NSIS.
- Sem assinatura digital: o SmartScreen avisa na instalação. O Controle Inteligente de Aplicativos do Windows 11 e o Norton 360 podem bloquear de vez (visto com uma versão de teste e com a v0.2.0); falta decidir a assinatura.
- 0600/0700 não têm efeito no Windows: vale a proteção da pasta do usuário (R15).

## 6. Pontos incertos

- Os três do terminal (saída dos comandos sem `/proc`, `conhost` que sobra, limite da linha de comando) foram resolvidos no M4.
- Docker ligado e Claude Code vistos com janela em 26/12/2026. O ↺ também: o Norton barrou um instalador vindo da rede, então a versão recusada segue o caminho do Portable (o ↺ abre a página de download) e fechar o Bento não a instala. Falta ver na janela o ↺ instalar e reabrir: só o CI provou.
