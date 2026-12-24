# Navegador integrado (Playwright ao vivo dentro da IDE)

O Claude CLI de cada aba testa páginas num Chromium do próprio Bento, **sem janela no sistema** (nada rouba o foco), e você assiste ao vivo na aba **Navegador** do editor: o ícone de globo na barra da aba abre o navegador como uma aba ao lado dos arquivos, que fecha no X como qualquer arquivo.

## Como funciona
1. Ao abrir o Claude CLI de uma aba, o Bento só **reserva** a porta do navegador da aba (um proxy TCP local, `LazyCdpProxy`). O Chromium `--headless=new` daquela aba, com perfil próprio (cookies e armazenamento isolados por aba), sobe na primeira conexão do MCP, no ▶ ou ao navegar pela barra de endereço.
2. O `--mcp-config` da aba ganha o servidor **`bento-browser`**: o MCP oficial do Playwright, com versão fixa no `package.json` do desktop-shell (`node <@playwright/mcp>/cli.js --cdp-endpoint ...`, sem npx: um processo por aba e nada de rede ao abrir o Claude), apontado para a porta da aba. Todas as ferramentas do Playwright funcionam como antes.
3. A aba Navegador (widget do Theia, `BentoBrowserWidget`) recebe a página por screencast (CDP `Page.startScreencast`, JPEG). Ela só assiste; quem age na página é o Playwright. A transmissão só roda com a aba à vista e só manda quadro quando a página muda.
4. Responsiva: a janela do Chromium headless é redimensionada para o tamanho da área da aba (`Browser.setWindowBounds`), então a página é desenhada no tamanho da tela e acompanha quando você redimensiona ou divide o editor. Se o Playwright fixar um viewport, só a imagem se ajusta.
5. Ponte: a view do Theia de cada aba tem o preload `preload/ideView.ts`, que expõe `window.bentoBrowser`. O main descobre a aba pelo remetente do IPC: uma view só controla o próprio navegador.
6. Botões da aba: **iniciar** / **parar** o navegador da aba. Fechar a aba ou o app encerra o navegador e apaga o perfil.

## Detalhes
- Executável (AppImage): o comando do `bento-browser` é o arquivo fixo do AppImage (`$APPIMAGE`) com `ELECTRON_RUN_AS_NODE=1` e o lançador `~/.config/bento/mcp/bento-browser-mcp.cjs`, que acha o `cli.js` pelo `APPDIR` da montagem nova. Antes o comando apontava para `/tmp/.mount_Bento-XXXX`, que some quando aquele Bento fecha ou atualiza; o Claude da aba sobrevive e não conseguia religar o MCP ("Connection closed" / "not connected"). Limite: sem user namespaces o AppRun põe `--no-sandbox` antes do script e o MCP não sobe.
- Porta da aba (`chooseTabDebugPort`): a que o MCP do Claude vivo dela chama agora (lida de `/proc`), depois a gravada no `--mcp-config`, senão `39300 + portOffset`. Nunca toma a porta de outra aba carregada nem a que o Claude vivo de outra aba chama: duas abas com a mesma porta gravada (ex.: "Aba 4" de dois projetos) não trocam de navegador depois de um reinício; só em `127.0.0.1`, aberta pelo proxy. Na abertura do Bento, toda aba com sessão `_claude` viva tem a porta reaberta, para o Claude que sobreviveu ao reinício não bater em porta fechada (`ECONNREFUSED`). Se um Claude vivo ainda chama uma porta antiga da aba (lida do `--cdp-endpoint` do MCP filho dele em `/proc`, `liveMcpPorts.ts`), essa porta também abre, ligada ao mesmo navegador; o navegador só para por ociosidade quando nenhuma das portas teve tráfego. O Chromium escuta numa porta interna livre (`--remote-debugging-port=0`, lida do `DevToolsActivePort` do perfil); o proxy repassa o HTTP `/json/*` e o WebSocket do CDP byte a byte. O Chromium monta o `webSocketDebuggerUrl` com o `Host` da requisição, então o WebSocket também passa pelo proxy (confirmado no `LazyCdpProxy.integration.spec.ts`).
- Ociosidade: 15 min sem tráfego no proxy e sem a aba Navegador assistindo, o Chromium para (perfil apagado). A porta continua reservada: a próxima chamada do MCP sobe o navegador de novo e o Playwright reconecta sozinho.
- Abre sozinha: a aba Navegador abre (sem roubar o foco) quando o MCP conecta e a cada comando que ele manda pelo proxy, no máximo um aviso a cada 3 s. Fechar a aba não impede: o próximo comando do Claude abre de novo, na aba do Bento cujo Claude pediu (o navegador é da aba, qualquer worktree que o Claude dela use).
- Transmissão que não começa (página carregando, Chromium reiniciando) solta a página e tenta de novo a cada 1 s; um novo pedido do painel também a reanima. O painel, rodando e sem nenhuma imagem, pede de novo a cada 4 s. Antes uma única falha deixava o painel com a bolinha verde e sem imagem até a página mudar.
- Página fechada com um pedido em aberto: o Chromium não responde, só avisa que a sessão acabou; o `CdpConnection` derruba na hora os pedidos dela, senão a fila da transmissão ficaria presa. A diferença entre janela e página é medida uma vez por janela: medir no meio de um redimensionamento daria janela inválida e página sem imagem.
- Abertura do Bento: Chromium com perfil na pasta `browser` que sobrou de um Bento morto à força é encerrado e o perfil apagado (`OrphanBrowserReaper`), antes do primeiro navegador da sessão subir.
- Chromium: o que o Playwright já baixou em `~/.cache/ms-playwright/chromium-*` (o mais novo). No Windows: `%LOCALAPPDATA%\ms-playwright` e, sem ele, o Chrome ou o Edge instalado. `BENTO_BROWSER_PATH` sobrescreve; `PLAYWRIGHT_BROWSERS_PATH` também é respeitado.
- Perfis: pasta `browser` da config do Bento (`BENTO_BROWSER_DIR` sobrescreve), 0700, apagada ao parar.
- Código: `core-domain/features/browser-preview` (regras), `main/features/browser-preview` (processo, CDP, screencast, registro, IPC), `renderer/features/browser-preview` (botão do globo), `bento-theia-extension/src/browser/BentoBrowserWidget.ts` e `BentoBrowserContribution.ts` (aba do editor), `main/bootstrap/buildBrowserPreview.ts`.

## Ligar e desligar (Configurações > Ferramentas)
- **bento-browser** ligado: a porta do navegador da aba é reservada com o Claude (o Chromium sobe no primeiro uso), o `--mcp-config` ganha o `bento-browser` e o globo aparece. Desligado: os navegadores abertos são fechados na hora, o globo some, o ▶ da aba Navegador recusa ("desligado em Configurações > Ferramentas") e o próximo Claude da aba abre sem o servidor.
- **Bloquear navegadores concorrentes** (padrão ligado): o Claude do Bento abre com `--disallowedTools mcp__playwright mcp__claude-in-chrome --no-chrome`. `mcp__<servidor>` casa todas as ferramentas do servidor (doc oficial de permissões do Claude Code); `--no-chrome` desliga o Claude in Chrome só naquela sessão. Fora do Bento nada muda.
- As escolhas ficam em `<config do Bento>/tools-settings.json` (0600; `BENTO_TOOLS_SETTINGS_PATH` sobrescreve), lidas a cada abertura do Claude. Valem para o próximo Claude de cada aba: use ↺ ao lado do CLI.

## Bolinha no globo
- Quando o Claude abre ou navega uma página e a aba Navegador não está transmitindo, o globo ganha uma bolinha. Abrir o Navegador (globo ou a própria aba) apaga.
- Abre sozinha: quando o Claude conecta no navegador da aba (conexão no proxy, que só o MCP usa), a aba Navegador abre no Theia daquela aba, sem roubar o foco. Se ela já está aberta (mesmo atrás de um arquivo), nada muda e vale a bolinha. Aba do Bento hibernada: só a bolinha.
- Vem de um observador CDP leve por navegador (`BrowserActivityObserver`: só `Target.setDiscoverTargets`, sem screencast nem anexar em página), que manda `bento:browser:activity` para a janela principal.

## Limites
- A aba é uma sequência de imagens (aprox. 5 a 15 quadros por segundo): bom para acompanhar, animações ficam picotadas.
- Você ainda não interage dentro da aba (clicar/digitar). É a próxima etapa.
- Claude rodando fora do Bento continua com o `playwright` do `~/.claude.json` (com janela).
- Sessões do Claude abertas antes desta versão não têm o `bento-browser`: use o botão ↺ (reiniciar Claude CLI) ao lado do CLI, ou dê `/exit` e abra o CLI de novo (o Bento reabre o Claude quando a sessão ficou só no shell). A conversa antiga continua acessível com `/resume`.
- Com o bloqueio desligado, o Claude pode ainda escolher o `playwright` ou o Claude in Chrome; a orientação do `--append-system-prompt` pede para usar o `bento-browser`.
- Se o Bento for morto à força, o Chromium fica vivo até a próxima abertura do Bento, que o encerra. Se a porta da aba estiver ocupada por outro programa, o Claude abre sem o `bento-browser` e a aba mostra "A porta N já está em uso".
- Sem Chromium no cache: o Claude abre normalmente, sem o `bento-browser`; a aba mostra como instalar (`npx playwright install chromium`).

## Testes (sem janela)
- `BrowserPreview.integration.spec.ts`: Chromium real, transmissão de página aberta por outro cliente, porta ocupada, fechamento do app, viewport acompanhando o tamanho da aba. Todo navegador criado no arquivo é morto no `afterAll`, mesmo se um `expect` falhar.
- `LazyCdpProxy.integration.spec.ts` (offset 1920): reservar não sobe o Chromium, a 1ª conexão sobe, o CDP passa pelo proxy, ocioso ele para e volta na próxima conexão.
- `OrphanBrowserReaper.spec.ts` (offset 1930): Chromium que sobrou é encerrado e o perfil apagado.
- `BrowserPreviewRegistry.spec.ts` (offset 2010-2012, sem Chromium): porta gravada reaberta no `restore`, reserva simultânea sem 2º proxy, aviso de conexão da IA. `BrowserTabEntries.spec.ts`: escolha da porta.
- `ScreencastRecovery.integration.spec.ts` (offset 2020): uma falha ao começar a transmissão não deixa o painel sem imagem; cada comando do Claude avisa a aba, no máximo 1 vez a cada 3 s.
- `BrowserMcpFlow.integration.spec.ts`: caminho completo (config da aba → proxy da aba → MCP do Playwright → clique → quadros na aba Navegador). Fica fora do `check:all`; rode com `BENTO_MCP_FLOW=1 npx vitest run packages/desktop-shell/src/main/features/browser-preview`.

## Gravar fluxos (v0.1.10)

O bento-browser sobe com `--caps devtools`, que liga as ferramentas de vídeo do `@playwright/mcp`. As gravações ficam em `<pasta da aba>/.bento/gravacoes/`, e o `.gitignore` dessa pasta tira tudo do git.

1. Vídeo, no bento-browser:
   - `browser_start_video`, com `size` igual à janela e `cursor: true` (ponteiro animado entre as ações);
   - `browser_video_show_actions`, que marca cada ação com um círculo no ponto do clique, um contorno no elemento e um balão com o nome da ação;
   - `browser_video_chapter`, que mostra um cartão de título para cada etapa;
   - `browser_stop_video`, que salva o `.webm`.
2. GIF, no bento-ide: `convert_video_to_gif` com o caminho do vídeo. Usa o ffmpeg que o Playwright baixa (`~/.cache/ms-playwright/ffmpeg-*`; no Windows, `%LOCALAPPDATA%\ms-playwright`), que só gera PNG; o `gifenc` monta o GIF.
3. Quadro, no bento-ide: `draw_flow_on_board` com título, passos (id, nome, descrição e print opcional) e ligações. O fluxo entra no Quadro do workspace da aba, abaixo do que já existe. Se o Quadro estiver aberto, os elementos aparecem na hora, sem recarregar. Para ideias e listas sem print, `write_on_board` recebe só o texto (e o `format`): texto e checklist vão soltos, sem caixa; lista e notas viram cartões; `A -> B` vira caixas e setas.

O Claude da aba recebe essas orientações no prompt do sistema. Elas valem para um Claude aberto depois da atualização: use ↺ na aba.
