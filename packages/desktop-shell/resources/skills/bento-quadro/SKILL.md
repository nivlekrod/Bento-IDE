---
name: bento-quadro
description: Use quando pedirem algo no Quadro (Excalidraw) do Bento ou nos lembretes do workspace, como "anota no quadro", "põe um to-do no quadro", "me lembra de X", "cria um lembrete", "marca o lembrete Y como feito", "desenha o fluxo de X", "faz um post-it por item", "o que tem no quadro?", "apaga/corrige o card Y do quadro" ou "limpa o quadro". Diz qual ferramenta do MCP bento-ide usar (write_on_board, draw_flow_on_board, read_board, erase_from_board, add_reminder, update_reminder, list_reminders, remove_reminder), qual format escolher e traz as chamadas prontas.
---

# Quadro e lembretes do Bento

Regra do projeto vence: se o CLAUDE.md, uma skill ou um hook do projeto define o fluxo (quando abrir aba, base, nome de branch, esperar ok, review), siga o projeto; esta skill só diz como chamar as ferramentas do Bento.
O Quadro é o Excalidraw do workspace da aba; os lembretes são do mesmo workspace (ícone de etiqueta na barra) e cada um vira um cartão na área "Lembretes" do Quadro. Mexa só pelas ferramentas `mcp__bento-ide__*` abaixo.
Sem essas ferramentas (Claude fora do Bento IDE), diga em uma linha que o Quadro só existe dentro dele.

## Qual usar
- Pendência para lembrar depois ("me lembra de", "lembrete") → `add_reminder` (título curto + texto com "- [ ]"). Concluir ou corrigir → `update_reminder`; achar o id → `list_reminders`.
- Nota corrida, to-do de rascunho, lista, fluxo só com texto → `write_on_board` (caixas, setas e posição o Bento monta).
- Fluxo com print de cada tela → `draw_flow_on_board`; vídeo gravado → `finish_recording` (skill bento-fluxos-e-gravacao).
- "O que tem no quadro?" → `read_board`, com `filter` quando souber o termo. Corrigir → `erase_from_board` e escrever de novo.

## format do write_on_board
- `text`: texto corrido sem caixa. `checklist`: "- [ ]"/"- [x]" viram ☐/☑, sem caixa. `list`/`note`: um cartão. `notes`: um post-it por item (até 24).
- `flow`: "A -> B", "A -[rótulo]-> B", "Nome: detalhe", só se pedirem fluxo. Sem format: seta → `flow`, caixinha → `checklist`, resto → `text`.

## Chamadas prontas
```json
add_reminder {"title": "Revisar PR do login", "text": "- [ ] testes\n- [ ] changelog"}
update_reminder {"id": "Xb3k9", "done": true}
update_reminder {"id": "Xb3k9", "text": "- [x] testes\n- [ ] changelog"}
list_reminders {"done": false}
remove_reminder {"id": "Xb3k9"}
write_on_board {"text": "- [ ] revisar PR\n- [x] subir banco", "title": "Hoje", "format": "checklist"}
write_on_board {"text": "Login -> Painel\nPainel -[sair]-> Login", "title": "Fluxo de login", "format": "flow"}
write_on_board {"text": "- Ideia A\n- Ideia B\n  - detalhe", "format": "notes"}
draw_flow_on_board {"title": "Cadastro", "steps": [{"id": "p1", "label": "Formulário", "image": ".bento/gravacoes/form.png"}, {"id": "p2", "label": "Sucesso"}]}
read_board {"filter": "login"}
erase_from_board {"filters": ["Fluxo de login"]}
```
- Lembrete: `title` ≤ 40, `text` ≤ 2000 (várias linhas), até 30 por workspace; `id` vem do `add_reminder` ou do `list_reminders`; `text` no update substitui o texto inteiro.
- `write_on_board`: `text` ≤ 8000, `title` ≤ 120; `filter` ≤ 60. `draw_flow_on_board`: `steps` 1 a 24, `image` PNG/JPEG da pasta da aba, sem `links` liga na ordem.
- `erase_from_board`: `filters` (1 a 20 termos) ou `all: true`, nunca os dois.

## Limites
- Lembretes valem só para o workspace da aba. Concluído fica riscado no ícone e no Quadro, não some.
- A pessoa pode editar o título e o texto do cartão no Quadro: o lembrete muda junto. Apagar o cartão não apaga o lembrete.
- `erase_from_board` nunca tira cartão de lembrete (nem de agente); `all: true` só quando pedirem com essas palavras.
- Escrever sempre acrescenta abaixo do que existe. `read_board` sem `filter` pode vir `truncated`.
- O projeto registra tarefas e decisões noutro lugar (card, issue, doc): quadro e lembretes não substituem esse registro.

## Não faça
- Abrir, ler ou editar o arquivo `.excalidraw` ou o registro direto.
- `remove_reminder` sem a pessoa pedir para remover (para fechar, `update_reminder` com `done`).
- Lembrete com `write_on_board`, ou escrever de novo para corrigir sem apagar antes (duplica).

Depois de chamar, responda em uma linha o que ficou no quadro ou no lembrete.
