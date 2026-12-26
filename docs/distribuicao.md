# Distribuição: AppImage e Windows com atualização pelo GitHub

O Bento é distribuído como um AppImage no Linux e, no Windows 10/11 x64, como instalador (`Bento-IDE-Setup.exe`) ou Portable (`Bento-IDE-Portable.exe`). Cada versão é uma Release do repositório público `nivlekrod/Bento-IDE`, e o Bento instalado se atualiza sozinho.

## Lançar uma versão

1. Suba a branch (`git push origin <branch>`) e espere o CI desse commit ficar verde.
2. Avance a `main` com fast-forward (`git push origin HEAD:main`). Se a `main` tiver commit que a branch não tem, o push recusa: pare e resolva antes, sem forçar.
3. O workflow `.github/workflows/release.yml` escolhe a próxima versão (patch a mais, `scripts/release/next-tag.mjs`), roda o pipeline (pulando o que o CI já aprovou) e só então cria a tag e publica a Release com os arquivos dos dois sistemas: `Bento-IDE.AppImage` e `latest-linux.yml`; `Bento-IDE-Setup.exe`, o `.blockmap` dele, `latest.yml` e `Bento-IDE-Portable.exe`. O nome do arquivo não tem versão: o updater troca o arquivo no lugar, e atalhos para ele continuam valendo.
4. A versão do app vem da tag. O `version` do `package.json` não precisa mudar.

Avanço só de documentação (`docs/`, `.md`) não gera versão. Para pular de versão, suba a tag à mão (`git tag v0.2.0 && git push origin v0.2.0`) num commit já na `main`.

A tag precisa ser maior que a anterior (semver). O updater ignora versão igual ou menor.

## CI a cada push: o mesmo pipeline da Release

`ci.yml` (cada push de branch, menos a `main`, e cada PR) e `release.yml` (push na `main` ou tag) chamam o mesmo `pipeline.yml`, no Ubuntu 22.04 (as etapas 3b e 4b usam Windows). Só a Release publica, então o que quebraria a Release quebra antes, no push. A preparação comum (Node 22, dependências do sistema com o tmux 3.2, `yarn install`, identidade git dos testes) fica em `.github/actions/setup`.

Cada etapa é um job com nome e chama um script do `package.json`. Na máquina, `yarn ci:local` roda as mesmas etapas na mesma ordem, e cada uma também roda sozinha. As etapas 1 a 4 correm em paralelo:

1. Workflows: `yarn ci:workflows` (actionlint em Docker, versão fixa). Erro de workflow apareceria só quando a tag subisse.
2. Qualidade: `yarn typecheck`, `yarn lint` e `yarn test:fitness`, cada um num passo.
3. Testes: `yarn test:unit`, com o tmux, git e node da máquina impressos antes. O Chromium e o ffmpeg do Playwright e a imagem `alpine:3` são baixados antes, para o navegador embutido, as gravações e o compose rodarem de verdade (no Windows, o Chrome da máquina e o ffmpeg). Sem navegador ou ffmpeg no CI, os testes falham em vez de serem pulados. Cada teste que falha vira anotação no commit, com arquivo e linha (reporter `github-actions`).
3b. Windows: as mesmas checagens e `yarn build` num `windows-latest`, sem WSL. O que ainda não roda lá está em `tests/fitness/baselines/windows-pending.json`.
4. Pacote: `yarn build:ide`, `yarn build`, `yarn ci:package` (AppImage com `--publish never`) e `yarn ci:verify-package`. O pacote conferido fica guardado como artefato por 7 dias. A versão vem de `BENTO_VERSION` (padrão `0.0.0-local`).
4b. Pacote do Windows: o mesmo no `windows-latest`, e depois `yarn ci:verify-installer`, que instala, atualiza pelo próprio electron-updater (`update-rehearsal.mjs`, com o pacote servido em 127.0.0.1), abre pelo Portable e desinstala com terminais abertos, sem janela. Ele mexe na conta de quem roda, então recusa rodar fora do CI.
5. Publicar, só na Release e só com 1 a 4b verdes: sobe exatamente os artefatos conferidos nas etapas 4 e 4b, sem gerar de novo.

O `verify-package.mjs` confere:
- o AppImage e o `latest-linux.yml` (no Windows, o instalador e o `latest.yml`), com a versão e o sha512 (senão o updater recusa);
- o que o main procura no pacote: Theia, extensões do editor, TypeScript do Volar, MCP do Playwright fora do asar e `app-update.yml`;
- um teste sem janela com o Electron do pacote: as dependências do main no asar e o backend do Theia carregando.

Antes do pipeline, a Release de uma tag enviada à mão roda `yarn ci:verify-tag <tag>`: formato `vX.Y.Z`, maior que todas as anteriores e com o commit já na `main`.

O push da branch roda o CI e o fast-forward da `main` roda a Release, com o mesmo commit. A Release pergunta à API do GitHub (`scripts/release/ci-approved.mjs`, permissão `actions: read`) se há um run do CI por push com sucesso nesse SHA: se há, pula as etapas 1 a 3; se não há ou a consulta falha, roda tudo. As etapas 4 e 4b rodam sempre, porque a versão vai gravada no pacote, e a 5 só publica com elas verdes e nenhuma etapa com falha ou cancelada. As releases entram em fila, uma de cada vez.

## Conferir se está tudo enviado e publicado

`yarn release:status` não muda nada e mostra: arquivos sem commit e commits sem push (fora `docs/planos/`, que é só local), commits da branch que ainda não estão na `main`, commits da `main` depois da última tag (sem release), o CI do topo da `main` e a Release publicada.

## Como o Bento se atualiza

1. Ao abrir, e depois a cada 6 h, o Bento lê o `latest-linux.yml` (no Windows, o `latest.yml`) da última Release (`features/app-release`).
2. Se tiver versão nova, ele baixa em segundo plano e deixa laranja o ↺ do Claude da aba (R75).
3. Clicar no ↺ reinicia o Bento já na versão nova, no mesmo lugar. Se você só fechar o Bento, a troca acontece ao fechar, e a próxima abertura já é a nova.

O AppImage e o Bento instalado no Windows se atualizam. O Portable só avisa: o mesmo ↺ abre a página de download. O mesmo vale se o antivírus do Windows barrar o instalador novo, que não tem assinatura digital (visto com o Norton): o Bento segue aberto e o ↺ leva à página de download. Em dev (`yarn dev:desktop`) o updater fica desligado.

O Bento sai com `app.exit`, que pula o evento `quit` em que o electron-updater instalaria sozinho. Por isso o `before-quit` chama `appRelease.installPending()`, já com o app encerrado: no Windows o instalador fecha à força o Bento que ainda estiver aberto.

## Gerar localmente

`yarn dist`. Ele faz o build do Theia, o build do app e gera o pacote deste sistema em `packages/desktop-shell/dist/` (o AppImage, ou o instalador e o Portable), sem publicar nada.

## O que vai dentro do pacote

- O app Electron (`out/`), com as dependências do main: `zod`, `diff`, `electron-updater` e o MCP do Playwright (fora do asar, porque roda em outro processo).
- As extensões VS Code do editor (`app-browser/plugins`: Volar, TypeScript, Prettier e gramáticas) em `resources/theia/plugins`. O `yarn build:ide` as baixa do Open VSX nas versões fixas de `app-browser/package.json` (`theiaPlugins`), e o backend do Theia as carrega com `--plugins=local-dir:`. Elas rodam num processo de extensões por aba, também com o Node do Electron.
- O Theia já empacotado (`app-browser/lib`) em `resources/theia/lib`. Ele roda com o próprio Electron como Node (`ELECTRON_RUN_AS_NODE`, ver `shared/nodeRuntime.ts`). Os módulos nativos dele usam N-API, então não precisam ser recompilados.
- Só no Windows: o serviço de sessões e o `node-pty`, fora do asar (`resources/app.asar.unpacked`).

## O que a máquina precisa ter

O Bento avisa na abertura quando falta algum destes. No Linux:

- `tmux` em `/usr/bin/tmux`: `sudo apt install tmux`
- Claude Code (`claude`): `curl -fsSL https://claude.ai/install.sh | bash`
- Chromium do Playwright, para o navegador integrado: `npx playwright install chromium`
- `libfuse2` (Ubuntu 24.04 / Pop!_OS 24.04: `libfuse2t64`), para rodar o AppImage

No Windows 10/11 x64 bastam o Claude Code e o Git para Windows. O navegador integrado usa o Chromium do Playwright, o Chrome ou o Edge que já estiver na máquina. Não precisa de WSL, Cygwin nem MSYS2.

## Instalar no Linux

1. Baixe o `Bento-IDE.AppImage` da última Release para `~/Applications/`.
2. Rode `chmod +x ~/Applications/Bento-IDE.AppImage`.
3. Abra uma vez.

Na abertura, o Bento grava `~/.local/share/applications/bento-ide.desktop` e o ícone, e a partir daí aparece na busca de apps (`features/app-release/infrastructure/DesktopEntryAdapter.ts`). Se você mover o arquivo, a próxima abertura corrige o caminho. As atualizações mantêm o nome do arquivo, então o atalho continua valendo.

Não use o AppImage de `packages/desktop-shell/dist/`: o `yarn dist` apaga essa pasta a cada build.

## Instalar no Windows

1. Baixe o `Bento-IDE-Setup.exe` da última Release e abra. Ele não tem assinatura digital, então o SmartScreen avisa: "Mais informações" e "Executar assim mesmo". Duas proteções podem bloquear sem dar essa opção (visto em 26/12/2026): o Controle Inteligente de Aplicativos do Windows 11, que barrou o `bento-ide.exe` de uma versão de teste e não aceita exceção por programa, e o Norton 360, que recusou o instalador da v0.2.0. O Bento não contorna nenhuma das duas: o que resolve é assinar o programa.
2. Ele instala só para a sua conta, em `%LOCALAPPDATA%\Programs\bento-ide`, sem pedir administrador, e cria os atalhos.

O `Bento-IDE-Portable.exe` roda sem instalar. Ele se extrai para uma pasta temporária própria a cada abertura, então demora mais para abrir (na primeira vez, com o antivírus, cerca de um minuto), e não se atualiza sozinho. A pasta sai ao fechar; se o Windows for desligado com ele aberto, ela fica no `%TEMP%` (cerca de 500 MB). Os dois usam a mesma configuração e os mesmos terminais.

Os terminais e o Claude seguem abertos com o Bento fechado, como no Linux com o tmux. Para isso o serviço de sessões roda de uma cópia do executável em `%LOCALAPPDATA%\bento\runtime\<versão>` (cerca de 200 MB). Atualizar ou desinstalar não encerra nenhum terminal. A cópia que ninguém usa sai na versão seguinte e ao desinstalar. Desinstalar não apaga configuração, cofre nem worktrees.
