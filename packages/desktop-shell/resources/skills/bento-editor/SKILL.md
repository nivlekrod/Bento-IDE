---
name: bento-editor
description: Use quando a pessoa falar do que está vendo no editor do Bento ou pedir para mostrar ou propor mudança nele, como "este arquivo", "o que selecionei", "isto aqui", "onde está o cursor", "abre o arquivo X na linha 40", "mostra no editor", "mostra o diff", "propõe a mudança no editor para eu aprovar" ou "tem erro neste arquivo?". Diz qual ferramenta do MCP bento-ide usar (get_workspace_context, apply_edit/check_edit, show_diff, open_file, get_diagnostics) e traz as chamadas prontas.
---

# Editor da aba

Regra do projeto vence: se o CLAUDE.md, uma skill ou um hook do projeto define o fluxo (quando abrir aba, base, nome de branch, esperar ok, review), siga o projeto; esta skill só diz como chamar as ferramentas do Bento.
Ferramentas do bento-ide: `mcp__bento-ide__get_workspace_context`, `apply_edit`, `check_edit`, `show_diff`, `open_file`, `open_file_at_line`, `reveal_file`, `get_diagnostics` e as avulsas `get_active_editor`, `get_active_file_content`, `get_editor_selection`, `get_cursor_position`, `get_open_files`.
Elas agem só no editor da aba onde este Claude roda, nunca no de outra aba. Para trabalhar noutra aba, peça uma aba (skill bento-abas).

## Qual usar
- "Este arquivo", "isto", "o que selecionei" → `get_workspace_context` (arquivo ativo, cursor, seleção, abertos e erros numa chamada). As avulsas só se precisar de um dado só.
- Conteúdo do arquivo ativo com o que não foi salvo → `get_active_file_content`.
- Propor mudança para a pessoa aprovar no editor (✓/✕) → `apply_edit`. Só mostrar, sem gravar → `show_diff`.
- Levar a pessoa a um arquivo → `open_file` (com `line`/`column`) ou `open_file_at_line`; só destacar na árvore → `reveal_file`.
- Erros e avisos → `get_diagnostics` (com `path`, só aquele arquivo).

## Chamadas prontas
```json
get_workspace_context {}
apply_edit {"path": "src/app.ts", "edits": [{"old_text": "const x = 1;", "new_text": "const x = 2;"}]}
check_edit {"edit_id": "<edit_id devolvido>"}
show_diff {"path": "src/app.ts", "new_content": "<conteúdo completo proposto>"}
open_file {"path": "src/app.ts", "line": 40, "column": 3}
open_file_at_line {"path": "src/app.ts", "line": 40}
reveal_file {"path": "src/app.ts"}
get_diagnostics {"path": "src/app.ts"}
get_diagnostics {}
```
- `apply_edit`: arquivo existente na pasta da aba; 1 a 50 `edits`, e cada `old_text` aparece exatamente uma vez (senão erro: ponha mais contexto).
- Aprovada, a resposta já traz `problems` do arquivo: não chame `get_diagnostics` depois.
- Veio `pending: true` → `check_edit` com o `edit_id` até ter o resultado.
- Recusada (`applied: false`) → pergunte o que mudar; não reenvie igual.
- `open_file` aceita outra worktree do projeto (só ver) e, fora do projeto, abre uma cópia só leitura; arquivo de segredo é recusado. PDF e imagem abrem no visualizador.
- `show_diff` só visualiza: o arquivo não muda.

## Limites
- Só a pasta da aba é editável; o resto é só leitura.
- A pessoa aprova cada `apply_edit`: junte as mudanças de um arquivo numa chamada.
- `line` e `column` começam em 1.
- O projeto define como revisar (MR, review próprio, editar direto): siga-o; `apply_edit` é para quando a pessoa quer aprovar aqui no editor.

## Não faça
- Repetir `apply_edit` que ficou pending: é `check_edit`.
- Usar `show_diff` achando que grava.
- Chamar cinco avulsas quando `get_workspace_context` traz tudo.
- Tentar abrir ou editar arquivo no editor de outra aba.
