---
name: bento-abas
description: Use quando pedirem uma aba nova do Bento ou uma worktree/branch, como "abre uma aba nova pra X", "joga isso numa aba", "manda pra outra aba", "cria uma worktree/branch pra tarefa Y", "investiga isso em paralelo", "abre a aba da tarefa a partir da base do servidor", quando o projeto exige uma aba por tarefa, para tarefa longa ou que precisa de navegador, editor ou quadro próprios, ou para saber "quantas abas tenho abertas" e o que roda nelas. Diz qual ferramenta do MCP bento-ide usar (list_tabs, open_tab, create_worktree ou subagente), como seguir o fluxo do projeto e traz as chamadas prontas.
---

# Abas e worktrees no Bento

Regra do projeto vence: se o CLAUDE.md, uma skill ou um hook do projeto define o fluxo (quando abrir aba, base, nome de branch, esperar ok, review), siga o projeto; esta skill só diz como chamar as ferramentas do Bento.
Ferramentas: `mcp__bento-ide__list_tabs`, `mcp__bento-ide__open_tab` e `mcp__bento-ide__create_worktree` (o esquema está aqui). Fora do Bento IDE elas não existem: diga isso em uma linha.

## Qual usar
- "quais abas tenho", "o que roda", ou antes de abrir (para não repetir uma) → `list_tabs` (só lê).
- "abre uma aba", "joga numa aba", "em paralelo" → `open_tab`; branch nova para ela → `folder: "new_worktree"` (uma chamada só).
- Tarefa longa ou com navegador/editor/quadro próprios, sem pedido de aba → ofereça em uma linha; só abra com o sim.
- "cria uma worktree/branch" e seguir aqui → `create_worktree`. Pesquisa que só volta texto → subagente, nunca aba.
- `folder`: `same` (padrão: mesma pasta, sem branch; não editem o mesmo arquivo), `worktree` + `worktree` (caminho que o `create_worktree` devolveu) ou `new_worktree` + `branch` (opcionais `base`, `repositories`, `skip_folders`).

## Chamadas prontas
```json
list_tabs {}
list_tabs {"all": true}
open_tab {"title": "Investigar login lento", "prompt": "<pedido completo>"}
open_tab {"title": "Pix", "prompt": "<pedido completo>", "folder": "new_worktree", "branch": "feat/pix", "base": "origin/develop"}
open_tab {"title": "Testes do pix", "prompt": "<pedido completo>", "folder": "worktree", "worktree": "/caminho/devolvido/worktrees/pix"}
create_worktree {"task": "pix", "branch": "feat/pix", "base": "develop"}
```
- `title` ≤ 40; `prompt` ≤ 8000; `task`/`branch`/`base` ≤ 100. `task` vira `<projeto>/worktrees/<task>` e, sem `branch`, a branch.
- `base`: local (`develop`) ou do servidor (`origin/develop`), que o Bento atualiza antes. Servidor sem resposta (VPN, fora do ar): a aba nasce da cópia local e a resposta traz `warnings`; repasse em uma linha.
- `repositories` (pasta mãe, até 3) e `skip_folders` (até 10, só se pedirem). `list_tabs`: `current` é esta aba, `visible` a da tela, `claude` running/exited/absent.

## Quando o projeto tem fluxo próprio
- Exige uma aba por tarefa: `open_tab` primeiro e não implemente aqui. Hook do projeto barrou edição fora da pasta da tarefa? É esperado → `open_tab`; nunca contorne pelo Bash.
- Aba nascendo da base do servidor: `base: "origin/<branch>"`, nunca a local (pode estar velha). Veio `warnings`? Peça à aba nova para atualizar quando o servidor voltar.
- "Só seguir depois que a aba abrir": a resposta do `open_tab` já confirma (`claudeStarted`). `list_tabs` só na dúvida, uma vez, nunca em loop.
- Nome de branch do projeto (ex.: `feature/<card>`): passe em `branch`; o Bento não impõe nome.

## O prompt da aba nova
O Claude de lá não vê esta conversa. Modelo:
"<objetivo em uma frase>. Leia o CLAUDE.md e as skills do projeto e siga o fluxo dele. Antes de tudo, atualize a base (git pull/fetch). Contexto: <arquivos, portas, erro, hipótese>. Entregue <teste verde, commit, resumo>. Espere o ok de <pessoa> antes de mexer no código, se o projeto pedir. Não faça <push, mexer em X>."

## Erros frequentes
- "Base X não encontrada" → use uma das parecidas que a mensagem lista (do servidor: `origin/<branch>`); não chute outra.
- "A branch ... já existe" ou "Já existe a pasta worktrees/..." → outro nome, ou `folder: "worktree"` com a que já existe.
- `open_tab` some ou "reinicie o Bento para usar as ferramentas novas" → este Claude é de antes da atualização: peça o ↺ laranja do Claude (ou reiniciar o Bento).

## Limites
- Uma aba por chamada, só quando pedirem; nunca repita para o mesmo pedido. Ela abre em segundo plano e a pessoa acompanha entrando nela.
- Fechar a aba apaga a worktree e a branch que o Bento criou (com mudanças, pede confirmação).
- `claudeStarted: false`: avise que o Claude da aba abre quando a pessoa entrar nela.

## Não faça
- `git worktree add` pelo Bash (negado: a do `create_worktree` já vem com `.env` e links).
- Abrir aba para pesquisa que um subagente resolve, ou consultar a aba nova em loop.

Depois de chamar, responda em uma linha: nome da aba (ou pasta e branch) e o aviso de `warnings`, se houver.
