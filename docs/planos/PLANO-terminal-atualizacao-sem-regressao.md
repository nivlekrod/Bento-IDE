# Terminal próprio: atualizar e reiniciar sem regredir

Desde a v0.1.45, atualizar o Bento funciona assim. O serviço que troca o tmux (`bento-mux`, `PLANO-terminal-proprio.md`) tem de manter tudo isto, no Linux e no Windows. Cada item já tem quem o garante hoje e o teste que o serviço novo precisa passar antes de substituir o tmux (gabarito da onda 2, `PLANO-terminal-entregas.md`).

## 1. O que a pessoa vê hoje

- O Bento baixa a versão nova sozinho, e o ↺ do Claude fica laranja com a dica "Bento vX pronto" (R75). É o único aviso: nada aparece na barra da janela. O ↺ só existe com o painel do CLI aberto.
- Clicar no ↺ laranja reinicia o Bento no mesmo projeto e na mesma aba. Terminais e Claudes continuam rodando, com a tela e a conversa. Se não reiniciar, a dica mostra o erro.
- Nunca clicar: segue na versão antiga, e a nova entra quando o Bento fechar.
- Depois de reiniciar, o ↺ continua laranja quando aquele Claude abriu antes da atualização (a versão nova vem antes desse aviso). O clique reabre na mesma conversa e ele passa a ver as ferramentas novas. Nunca é automático.
- O backend do Theia do app anterior não sobra vivo depois do reinício (R78).
- As skills do Bento instaladas no projeto se atualizam sozinhas, menos as editadas à mão (R74). O Claude aberto lê a versão nova depois do ↺.

## 2. Invariantes e quem garante hoje

1. **Sessões sobrevivem ao app.** Fechar ou reiniciar o Bento não mata terminal nem Claude: `container.shutdown()` não encerra o servidor do tmux. Hoje: tmux num socket próprio, fora do processo do Electron. Serviço novo: processo à parte, que não morre com o app, nem quando o app sai por `app.exit` durante a instalação.
2. **Reabrir no mesmo lugar.** `restart-place.json` (0600, vale 5 min e uma vez só) guarda workspace, projeto e aba. Na abertura, as abas voltam do `tabs.json` e se religam às sessões vivas pelo nome (`<aba>`, `<aba>_claude`, `<aba>_cmd<n>`). Serviço novo: listar e religar sessões pelo mesmo nome, sem recriar a que está viva.
3. **Tela e conversa intactas.** O terminal religado mostra o que já estava na tela e continua recebendo saída. Hoje: o tmux guarda a tela; as fotos de sessão (`SessionSnapshots`) servem só para depois de reiniciar o computador. Serviço novo: o xterm headless de cada sessão devolve a tela ao religar.
4. **MCP no mesmo endereço.** A porta (`mcp/port`) e o segredo HMAC ficam gravados, então o Claude que sobreviveu continua falando com o MCP do app novo. Serviço novo: não pode mudar como o Claude é lançado (`--mcp-config`) nem o ambiente que ele herda (porta, token, `BENTO_TAB_INDEX`, `BENTO_PORT_OFFSET`).
5. **Saber quem abriu antes.** `claude-launches.json` grava, por aba, a versão do Bento e o hash do catálogo de ferramentas na hora de lançar o Claude. É o que acende o ↺ laranja. Serviço novo: o lançamento continua passando pelo mesmo ponto que grava essa marca. Uma sessão que nasceu no tmux e foi religada pelo serviço novo conta como "abriu antes".
6. **↺ reabre na mesma conversa.** `reopenTerminalKeepingConversation` encerra só o Claude da aba e relança com `--resume` na mesma pasta. Serviço novo: encerrar e relançar uma sessão sem tocar nas outras da aba, nem no terminal comum.
7. **Instalar ao sair.** `installPending()` roda no `before-quit` e no `window-all-closed`, antes de o app sair. O relaunch usa o AppImage novo (`APPIMAGE`, ou o caminho do `appimage-filename-updated`). Serviço novo: um processo filho vivo não pode segurar o arquivo do app. No Windows, isso pode travar o instalador e deixar o app sem abrir (relato em `PLANO-terminal-windows-testes.md`).
8. **Serviço de versão diferente.** O app novo pode encontrar o serviço da versão anterior ainda rodando. O aperto de mão com versão decide: protocolo compatível religa; incompatível avisa e oferece reiniciar o serviço, sem matar as sessões sem o ok da pessoa.

## 3. Testes que o serviço novo precisa passar (gabarito)

- Com o adaptador do tmux e com o do serviço, pela mesma porta (`TerminalSessionGateway`):
  - fechar o app (shutdown) e abrir de novo: as sessões continuam vivas, com o mesmo nome, e a tela volta;
  - ↺ laranja de versão nova com o relaunch simulado: o lugar é gravado antes de o app sair e lido uma vez só na abertura;
  - Claude lançado, app reiniciado: a marca de lançamento existe, o ↺ fica laranja com catálogo novo e normal com o mesmo catálogo;
  - ↺ laranja: só a sessão `_claude` da aba é relançada, com `--resume`; o terminal comum e os `_cmd` não mudam;
  - instalar ao sair com uma sessão viva: o arquivo do app é trocado e o relaunch abre a versão nova.
- No app instalado, a cada onda, o roteiro do item 1 feito à mão com duas abas: uma com Claude rodando uma tarefa longa e outra com servidor de dev.
- Fitness que já valem e continuam valendo: `app-update.fitness.spec.ts` (R75), `theia-backend-orphans.fitness.spec.ts` (R78) e `project-skills.fitness.spec.ts` (R74). Quando o serviço entrar, a regra da sobrevivência ao app vira fitness própria.

## 4. Quando para a troca

Se qualquer item da seção 2 regredir no gabarito ou no roteiro, a onda não sai. O adaptador do tmux continua sendo o padrão até o serviço passar em tudo.
