---
name: bento-navegador
description: Use quando for abrir, testar ou explorar uma página no navegador da aba do Bento, como "abre o app na porta 3000", "testa o login", "clica em X e vê o que acontece", "confere se a tela Y mostra Z", "entra como admin", "o navegador não abre" ou "mostra a página de outra aba". Diz a ordem barata (código antes da página, browser_find, passos juntos, teto de ações), o que é bloqueado e traz as chamadas prontas do bento-ide e do bento-browser.
---

# Navegador da aba

Regra do projeto vence: se o CLAUDE.md, uma skill ou um hook do projeto define o fluxo (quando abrir aba, base, nome de branch, esperar ok, review), siga o projeto; esta skill só diz como chamar as ferramentas do Bento.
O navegador é da aba (a pessoa assiste na aba Navegador). Use só o bento-browser (`mcp__bento-browser__*`) e o bento-ide (`mcp__bento-ide__open_local_app`, `browser_here`, `click_smart`, `scroll_page`, `close_browser`, `save_session`, `use_session`). Nunca o MCP do playwright nem o Claude in Chrome.

## Qual usar (na ordem barata, antes da primeira ação)
1. Leia o código antes da página: rotas, componentes, `data-testid`. Você já chega sabendo onde clicar.
2. Fluxo já salvo → `run_saved_flow` (skill bento-fluxos-e-gravacao). Verificação nova e repetível → script Playwright headless pelo terminal. Explorar → bento-browser.
3. Pergunte em vez de despejar: `browser_find` no lugar de `browser_snapshot`, também para ver o efeito de uma ação.
4. Junte passos: `browser_fill_form` para formulário; `browser_run_code_unsafe` para vários de uma vez.
5. Defina um teto de N ações (ex.: 15). Chegou em N sem resolver: pare e pergunte.
- O projeto tem e2e próprio (Playwright, Cypress): a prova roda pelo comando de teste dele no terminal; o navegador da aba explora, não substitui.

## Chamadas prontas
```json
open_local_app {"port": 3000, "path": "/login"}
browser_find {"text": "Entrar"}
browser_fill_form {"fields": [{"name": "E-mail", "type": "textbox", "target": "#email", "value": "qa@x.dev"}]}
click_smart {"role": "button", "name": "Entrar"}
click_smart {"text": "Salvar", "mode": "dom"}
scroll_page {"to": "bottom"}
scroll_page {"text": "Rodapé"}
browser_verify_text_visible {"text": "Bem-vinda"}
browser_wait_for {"text": "Carregado", "time": 10}
browser_console_messages {"level": "error"}
browser_network_request {"index": 3, "part": "response-body"}
save_session {"profile": "qa.admin", "check": {"text_visible": "Sair"}, "login_flow": "login-admin"}
use_session {"profile": "qa.admin", "check": {"url_contains": "/painel"}}
browser_take_screenshot {"filename": ".bento/gravacoes/prova-login.png"}
browser_here {}
close_browser {}
```
- `open_local_app` só abre `localhost`: confere a porta e abre; se nada responde, suba o servidor ou avise.
- `click_smart`: um alvo só (`role` + `name`, `text` ou `selector`); `mode` auto (padrão), real ou dom. Use quando o clique falha ou não faz nada: ele diz o motivo e contorna.
- `scroll_page`: um de `to` (top/bottom), `pixels` (negativo sobe) ou `text`.
- `save_session` depois do primeiro login; `use_session` troca de papel numa chamada. `profile`: minúsculas, números, ponto, _ e hífen.

## Conferir e depurar
- Passou ou falhou: `browser_verify_text_visible`, `browser_verify_element_visible`, `browser_verify_value`; não `browser_evaluate`.
- `browser_evaluate` e `browser_run_code_unsafe` rodam código livre: só se nada acima servir.
- Página errada, de outra aba ou worktree, ou bento-browser falhando → `browser_here` antes de tudo.

## Limites (negado pelo Bento)
- `browser_take_screenshot` com `fullPage: true` ou `scale: "device"`: para ver mais, `scroll_page`.
- `browser_network_requests` com `static: true`.
- `browser_navigate` com URL `file://`.
- O teto de ações vale para a tarefa toda, não por página.
- Print só como prova para a pessoa, salvo em arquivo (`filename`), nunca para você ver a tela. Para achar algo, `browser_find`.

## Não faça
- Snapshot depois de cada ação, ou navegar passo a passo um fluxo que já está salvo.
- `curl` + `browser_navigate` para começar num app local: é `open_local_app`.
- Passar do teto de ações sem perguntar.
