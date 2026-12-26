<div align="center">

<img src="https://raw.githubusercontent.com/nivlekrod/Bento-IDE/main/packages/desktop-shell/build/icon.svg" alt="Ícone do Bento IDE: painéis de editor e terminal" width="128">

# Bento IDE

**IDE para Linux e Windows que organiza o trabalho com o Claude Code em abas, cada uma com seu terminal, editor e navegador.**

[![Versão](https://img.shields.io/github/v/release/nivlekrod/Bento-IDE?label=vers%C3%A3o&color=a78bfa&labelColor=181a1f)](https://github.com/nivlekrod/Bento-IDE/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/nivlekrod/Bento-IDE/ci.yml?branch=main&label=CI&labelColor=181a1f)](https://github.com/nivlekrod/Bento-IDE/actions/workflows/ci.yml)
![Plataforma](https://img.shields.io/badge/plataforma-Linux%20%7C%20Windows-a1a1aa?labelColor=181a1f)

[Baixar](https://github.com/nivlekrod/Bento-IDE/releases/latest) ·
[O que oferece](#o-que-oferece) ·
[Skills](#skills) ·
[MCP](#o-que-o-mcp-oferece) ·
[Instalar](#instalar) ·
[Desenvolver](#desenvolver) ·
[Documentação](#documentação)

</div>

## O que oferece

### Abas e worktrees

- Cada aba tem o seu Claude, terminal, editor e navegador.
- O Claude cria worktrees e abre novas abas em segundo plano, já com `.env` e dependências do projeto.
- Worktrees dividem os containers de banco e afins; o app de cada uma sobe na sua porta.
- Abas paradas hibernam e voltam na mesma conversa.

### Editor e revisão

- Editor baseado no Theia, com TypeScript, Vue e Prettier.
- Lista de arquivos modificados pela aba, com as linhas alteradas marcadas no editor.
- Edições propostas pelo Claude aparecem no editor para você aprovar.

### Terminal

- Sessões em tmux, com histórico de comandos por aba.
- Depois de reiniciar o computador, as telas voltam e os comandos interrompidos podem ser rodados de novo.
- Projetos Python já abrem com o virtualenv ativo.

### Navegador integrado

- O Claude testa o app local enquanto você assiste.
- Fluxos salvos se repetem sem gastar tokens.
- Gravação dos fluxos em vídeo e GIF.

### Organização

- **Central de Agentes:** todas as abas abertas, quem está rodando e a memória de cada uma.
- **Workspaces:** projetos ordenados e coloridos, com lembretes.
- **Quadro:** checklists, notas e fluxogramas que você e o Claude escrevem.
- **Recursos:** containers, volumes e worktrees do projeto, e o que dá para liberar.
- **Skills** (na próxima versão): instaladas por projeto, com atualização ([como instalar](#skills)).

## Skills

> Chegam numa próxima versão: a release publicada ainda não tem as skills.

As skills do Bento ensinam o Claude a usar os recursos do IDE sem gastar tokens descobrindo como.

- `bento-abas`: quando abrir uma aba, criar uma worktree ou usar um subagente, com as chamadas prontas.

Para instalar num projeto:

1. Abra uma aba do projeto.
2. Clique em **Skills** na barra de abas.
3. Escolha **Instalar** ou **Instalar todas**.
4. Se o Claude já estiver aberto, escolha **Reabrir o Claude (mantém a conversa)**.

Elas vão para `.claude/skills/` do projeto, fora do git, e valem também nas worktrees. A skill que você não editou se atualiza sozinha; a editada nunca é sobrescrita sem pedir. Para instalar sozinho em projetos novos, ligue a opção em **Ferramentas** (vem desligada).

## O que o MCP oferece

Cada aba abre o Claude já ligado a dois servidores MCP: **bento-ide**, que fala com o IDE, e **bento-browser**, que controla o navegador da aba com o Playwright. A tela **Ferramentas** lista cada uma.

<details>
<summary><b>bento-ide: editor e arquivos</b></summary>

- **Ver o que você está vendo:** `get_workspace_context`, `get_active_editor`, `get_editor_selection`, `get_cursor_position`, `get_active_file_content`, `get_open_files`, `get_diagnostics`.
- **Abrir e mostrar:** `open_file`, `open_file_at_line`, `reveal_file`, `show_diff`, `execute_ide_command`.
- **Editar com a sua aprovação:** `apply_edit`, `check_edit`.

</details>

<details>
<summary><b>bento-ide: abas, ambiente e navegador da aba</b></summary>

- **Abas e worktrees:** `create_worktree`, `open_tab`.
- **App local e navegador:** `open_local_app`, `browser_here`, `scroll_page`, `click_smart`, `close_browser`.
- **Recursos do projeto:** `list_environment_resources` (só leitura).

</details>

<details>
<summary><b>bento-ide: fluxos, gravação e Quadro</b></summary>

- **Repetir sem IA:** `save_flow`, `run_saved_flow`, `save_session`, `use_session`.
- **Gravação:** `prepare_recording`, `finish_recording`, `check_video`, `convert_video_to_gif`.
- **Quadro:** `write_on_board`, `read_board`, `draw_flow_on_board`, `erase_from_board`.

</details>

<details>
<summary><b>bento-browser: principais ferramentas</b></summary>

- **Navegar e agir:** abrir páginas, achar elementos, clicar, digitar e preencher formulários.
- **Conferir:** texto, elemento e valor na tela, com resposta de passou ou falhou.
- **Inspecionar:** prints, console e requisições.
- **Sessão e vídeo:** salvar e restaurar o login, gravar a página em capítulos.

As que executam código livre na página pedem a sua aprovação antes.

</details>

## Instalar

### Linux

O Bento precisa de `tmux`, do Claude Code, do Chromium do Playwright e do `libfuse2`:

```bash
sudo apt install tmux libfuse2        # Ubuntu / Pop!_OS 24.04: libfuse2t64
curl -fsSL https://claude.ai/install.sh | bash
npx playwright install chromium
```

Depois baixe e abra o AppImage:

```bash
mkdir -p ~/Applications
curl -L -o ~/Applications/Bento-IDE.AppImage \
  https://github.com/nivlekrod/Bento-IDE/releases/latest/download/Bento-IDE.AppImage
chmod +x ~/Applications/Bento-IDE.AppImage
~/Applications/Bento-IDE.AppImage
```

Na primeira abertura o Bento aparece na busca de apps. Depois ele se atualiza sozinho.

### Windows 10 e 11

Precisa do [Git para Windows](https://git-scm.com/download/win) e do Claude Code, sem WSL:

```powershell
irm https://claude.ai/install.ps1 | iex
```

Baixe da [última versão](https://github.com/nivlekrod/Bento-IDE/releases/latest):

- `Bento-IDE-Setup.exe`: instala só para a sua conta e se atualiza sozinho.
- `Bento-IDE-Portable.exe`: roda sem instalar e só avisa quando há versão nova.

Os dois não têm assinatura digital: no aviso do SmartScreen, escolha "Mais informações" e "Executar assim mesmo". Com o Controle Inteligente de Aplicativos do Windows 11 ligado, ou com alguns antivírus (visto com o Norton 360), o Bento pode ser bloqueado sem essa opção.

## Desenvolver

Precisa de Node 22 e Yarn 1.

```bash
yarn install
yarn build:ide      # Theia e extensões do editor
yarn dev:desktop    # abre o app em modo de desenvolvimento
yarn check:all      # tipos, lint, unitários e regras de arquitetura
```

O código fica em `packages/`:

- `core-domain`: regras puras, sem Electron nem React.
- `desktop-shell`: app Electron e interface.
- `ide-workbench`: Theia e a extensão do Bento.

## Documentação

- [Regras do projeto](docs/constitution.md)
- [Design system](docs/system-design.md)
- [Distribuição e atualização](docs/distribuicao.md)
- [Ciclo de vida das abas](docs/ciclo-de-vida-das-abas.md)
- [Navegador integrado](docs/navegador-integrado.md)

## Licença

© 2026 Bento IDE. Todos os direitos reservados.

Este repositório não concede licença de uso, cópia, modificação ou redistribuição do código. Componentes de terceiros seguem as licenças dos respectivos autores.
