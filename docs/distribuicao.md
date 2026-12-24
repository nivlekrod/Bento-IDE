# Distribuição: AppImage com atualização pelo GitHub

O Bento é distribuído como um AppImage. Cada versão é uma Release do repositório público `helxysa/Bento-IDE`, e o Bento instalado se atualiza sozinho.

## Lançar uma versão

1. Suba a branch (`git push origin <branch>`) e espere o CI desse commit ficar verde.
2. Avance a `main` com fast-forward (`git push origin HEAD:main`). Se a `main` tiver commit que a branch não tem, o push recusa: pare e resolva antes, sem forçar.
3. O workflow `.github/workflows/release.yml` escolhe a próxima versão (patch a mais, `scripts/release/next-tag.mjs`), roda o pipeline (pulando o que o CI já aprovou) e só então cria a tag e publica a Release com o `Bento-IDE.AppImage` e o `latest-linux.yml`. O nome do arquivo não tem versão: o updater troca o arquivo no lugar, e atalhos para ele continuam valendo.
4. A versão do app vem da tag. O `version` do `package.json` não precisa mudar.

Avanço só de documentação (`docs/`, `.md`) não gera versão. Para pular de versão, suba a tag à mão (`git tag v0.2.0 && git push origin v0.2.0`) num commit já na `main`.

A tag precisa ser maior que a anterior (semver). O updater ignora versão igual ou menor.

## CI a cada push: o mesmo pipeline da Release

`ci.yml` (cada push de branch, menos a `main`, e cada PR) e `release.yml` (push na `main` ou tag) chamam o mesmo `pipeline.yml`, no Ubuntu 22.04 (só a etapa 3b usa Windows). Só a Release publica, então o que quebraria a Release quebra antes, no push. A preparação comum (Node 22, dependências do sistema com o tmux 3.2, `yarn install`, identidade git dos testes) fica em `.github/actions/setup`.

Cada etapa é um job com nome e chama um script do `package.json`. Na máquina, `yarn ci:local` roda as mesmas etapas na mesma ordem, e cada uma também roda sozinha. As etapas 1 a 4 correm em paralelo:

1. Workflows: `yarn ci:workflows` (actionlint em Docker, versão fixa). Erro de workflow apareceria só quando a tag subisse.
2. Qualidade: `yarn typecheck`, `yarn lint` e `yarn test:fitness`, cada um num passo.
3. Testes: `yarn test:unit`, com o tmux, git e node da máquina impressos antes. Cada teste que falha vira anotação no commit, com arquivo e linha (reporter `github-actions`).
3b. Windows: as mesmas checagens e `yarn build` num `windows-latest`, sem WSL. O que ainda não roda lá está em `tests/fitness/baselines/windows-pending.json`.
4. Pacote: `yarn build:ide`, `yarn build`, `yarn ci:package` (AppImage com `--publish never`) e `yarn ci:verify-package`. O pacote conferido fica guardado como artefato por 7 dias. A versão vem de `BENTO_VERSION` (padrão `0.0.0-local`).
5. Publicar, só na Release e só com 1 a 4 (e a 3b) verdes: sobe exatamente o artefato conferido na etapa 4, sem gerar de novo.

O `verify-package.mjs` confere:
- o AppImage e o `latest-linux.yml`, com a versão e o sha512 (senão o updater recusa);
- o que o main procura no pacote: Theia, extensões do editor, TypeScript do Volar, MCP do Playwright fora do asar e `app-update.yml`;
- um teste sem janela com o Electron do pacote: as dependências do main no asar e o backend do Theia carregando.

Antes do pipeline, a Release de uma tag enviada à mão roda `yarn ci:verify-tag <tag>`: formato `vX.Y.Z`, maior que todas as anteriores e com o commit já na `main`.

O push da branch roda o CI e o fast-forward da `main` roda a Release, com o mesmo commit. A Release pergunta à API do GitHub (`scripts/release/ci-approved.mjs`, permissão `actions: read`) se há um run do CI por push com sucesso nesse SHA: se há, pula as etapas 1 a 3; se não há ou a consulta falha, roda tudo. A etapa 4 roda sempre, porque a versão vai gravada no AppImage, e a 5 só publica com ela verde e nenhuma etapa com falha ou cancelada. As releases entram em fila, uma de cada vez.

## Conferir se está tudo enviado e publicado

`yarn release:status` não muda nada e mostra: arquivos sem commit e commits sem push (fora `docs/planos/`, que é só local), commits da branch que ainda não estão na `main`, commits da `main` depois da última tag (sem release), o CI do topo da `main` e a Release publicada.

## Como o Bento se atualiza

1. Ao abrir, e depois a cada 6 h, o Bento lê o `latest-linux.yml` da última Release (`features/app-release`).
2. Se tiver versão nova, ele baixa em segundo plano e mostra uma notificação do sistema.
3. Clicar na notificação reinicia o Bento já na versão nova. Se você só fechar o Bento, a troca acontece ao fechar, e a próxima abertura já é a nova.

Só o AppImage se atualiza. Em dev (`yarn dev:desktop`) o updater fica desligado, porque não existe `APPIMAGE`.

O Bento sai com `app.exit`, que pula o evento `quit` em que o electron-updater instalaria sozinho. Por isso o `before-quit` chama `appRelease.installPending()`.

## Gerar localmente

`yarn dist`. Ele faz o build do Theia, o build do app e gera `packages/desktop-shell/dist/Bento-IDE.AppImage`, sem publicar nada.

## O que vai dentro do AppImage

- O app Electron (`out/`), com as dependências do main: `zod`, `diff`, `electron-updater` e o MCP do Playwright (fora do asar, porque roda em outro processo).
- As extensões VS Code do editor (`app-browser/plugins`: Volar, TypeScript, Prettier e gramáticas) em `resources/theia/plugins`. O `yarn build:ide` as baixa do Open VSX nas versões fixas de `app-browser/package.json` (`theiaPlugins`), e o backend do Theia as carrega com `--plugins=local-dir:`. Elas rodam num processo de extensões por aba, também com o Node do Electron.
- O Theia já empacotado (`app-browser/lib`) em `resources/theia/lib`. Ele roda com o próprio Electron como Node (`ELECTRON_RUN_AS_NODE`, ver `shared/nodeRuntime.ts`). Os módulos nativos dele usam N-API, então não precisam ser recompilados.

## O que a máquina precisa ter

O Bento avisa na abertura quando falta algum destes:

- `tmux` em `/usr/bin/tmux`: `sudo apt install tmux`
- Claude Code (`claude`): `curl -fsSL https://claude.ai/install.sh | bash`
- Chromium do Playwright, para o navegador integrado: `npx playwright install chromium`
- `libfuse2` (Ubuntu 24.04 / Pop!_OS 24.04: `libfuse2t64`), para rodar o AppImage

## Instalar

1. Baixe o `Bento-IDE.AppImage` da última Release para `~/Applications/`.
2. Rode `chmod +x ~/Applications/Bento-IDE.AppImage`.
3. Abra uma vez.

Na abertura, o Bento grava `~/.local/share/applications/bento-ide.desktop` e o ícone, e a partir daí aparece na busca de apps (`features/app-release/infrastructure/DesktopEntryAdapter.ts`). Se você mover o arquivo, a próxima abertura corrige o caminho. As atualizações mantêm o nome do arquivo, então o atalho continua valendo.

Não use o AppImage de `packages/desktop-shell/dist/`: o `yarn dist` apaga essa pasta a cada build.
