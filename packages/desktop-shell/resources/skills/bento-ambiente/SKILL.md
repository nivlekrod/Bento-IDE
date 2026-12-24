---
name: bento-ambiente
description: Use antes de subir serviços ou escolher porta numa aba do Bento, como "sobe o banco", "docker compose up", "roda o app", "em que porta isso sobe nesta aba?", "tem container rodando?", "a porta já está em uso", e quando pedirem para salvar, desfazer ou refazer no editor. Diz como reaproveitar containers (list_environment_resources), a porta de cada aba (BENTO_PORT_OFFSET), o que o execute_ide_command faz e traz as chamadas prontas.
---

# Ambiente da aba: containers, portas e comandos

Regra do projeto vence: se o CLAUDE.md, uma skill ou um hook do projeto define o fluxo (quando abrir aba, base, nome de branch, esperar ok, review), siga o projeto; esta skill só diz como chamar as ferramentas do Bento.
Ferramentas do bento-ide: `mcp__bento-ide__list_environment_resources` e `mcp__bento-ide__execute_ide_command`. Terminal é o Bash do próprio Claude, que roda na pasta da aba.

## Qual usar
- Antes de `docker compose up` ou `docker run` → `list_environment_resources`: o que está up no projeto (serviço, portas, de qual worktree ou da raiz), o que está parado e alertas.
- O serviço já está up (banco, Redis, fila) → reaproveite: mesma porta, sem subir outra cópia por worktree.
- Não está, ou precisa de um isolado → suba normalmente. A consulta é só informativa: nunca impede nada.
- Salvar, desfazer ou refazer no editor da aba → `execute_ide_command`.
- Rodar app, testes, build, git → Bash.

## Chamadas prontas
```json
list_environment_resources {}
execute_ide_command {"command": "core.save"}
execute_ide_command {"command": "core.saveAll"}
execute_ide_command {"command": "core.undo"}
execute_ide_command {"command": "core.redo"}
```
- `execute_ide_command` aceita só esses quatro: sem terminal, tarefas ou depuração.
- A resposta de `list_environment_resources` traz `running` (com `ports` e `environment`), `stoppedInProject`, `alerts` (serviço duplicado entre worktrees, volume órfão) e `dockerAvailable`.

## Portas por aba
- Cada aba nasce com `BENTO_TAB_INDEX` (1, 2, 3...) e `BENTO_PORT_OFFSET` = (índice - 1) × 20 no ambiente do terminal.
- Servidor de dev nesta aba: porta base + `$BENTO_PORT_OFFSET` (ex.: `PORT=$((3000 + BENTO_PORT_OFFSET)) yarn dev`), para não brigar com a outra aba.
- Depois, `open_local_app` com essa porta (skill bento-navegador).
- Worktree de repositório único com compose: o Bento já junta banco e afins com a pasta original (o `up` diz "Running") e o app ganha a cópia `<app>-bento-aba<n>` na porta da aba. Não mexa em `COMPOSE_PROJECT_NAME` nem `COMPOSE_FILE`.
- Se o compose não pôde ser compartilhado, a aba fica isolada e o Bento diz o motivo.
- Projeto com portas e comando próprios (compose, `.env`, script): suba pelo comando dele; o `BENTO_PORT_OFFSET` só soma em cima da porta do projeto (8080 vira 8080 + offset nesta aba).

## Limites
- Containers de outra worktree são de outra aba: reaproveite pela porta; não pare nem recrie sem pedido.
- Porta ocupada: veja em `list_environment_resources` de quem é antes de matar processo.
- Worktree nova só por `create_worktree` (skill bento-abas); `git worktree add` pelo Bash é negado.

## Não faça
- `docker compose up` sem consultar antes o que já está up.
- `docker compose down` ou `docker rm` em container que não foi você que subiu nesta aba.
- Porta fixa num servidor de dev quando há outras abas do projeto abertas.
- Procurar comando de terminal no `execute_ide_command`.

Depois, responda em uma linha o que reaproveitou ou subiu e em que porta.
