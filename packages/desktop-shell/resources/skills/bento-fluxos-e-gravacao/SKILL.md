---
name: bento-fluxos-e-gravacao
description: Use quando for salvar ou repetir um fluxo do navegador do Bento, ou gravar vídeo/GIF dele, como "salva esse fluxo", "roda o fluxo de login de novo", "confere se o cadastro ainda funciona", "grava um vídeo do fluxo", "faz um GIF disso", "o vídeo saiu vazio" ou "converte o vídeo em GIF". Diz quando usar save_flow/run_saved_flow (repetir sem IA) e a sequência da gravação (prepare_recording, browser_start_video, capítulos, finish_recording), com as chamadas prontas.
---

# Fluxos salvos e gravação

Regra do projeto vence: se o CLAUDE.md, uma skill ou um hook do projeto define o fluxo (quando abrir aba, base, nome de branch, esperar ok, review), siga o projeto; esta skill só diz como chamar as ferramentas do Bento.
Ferramentas do bento-ide: `mcp__bento-ide__save_flow`, `mcp__bento-ide__run_saved_flow`, `mcp__bento-ide__prepare_recording`, `mcp__bento-ide__finish_recording`, `mcp__bento-ide__check_video`, `mcp__bento-ide__convert_video_to_gif`. Do bento-browser: `browser_start_video`, `browser_video_show_actions`, `browser_video_chapter`, `browser_stop_video`.

## Qual usar
- Verificar de novo um fluxo já explorado (login, cadastro) → `run_saved_flow`: repete sem IA e só aponta o passo que falhou. Sem `name`, lista os salvos.
- Explorou e deu certo um fluxo que vai ser verificado de novo → `save_flow` com `checks` do resultado final.
- Vídeo + GIF + fluxo no Quadro → a sequência de gravação abaixo, fechando com `finish_recording`.
- Só conferir um vídeo → `check_video`. Só o GIF de um vídeo pronto → `convert_video_to_gif`.

## Chamadas prontas: salvar e repetir
```json
save_flow {"name": "login-admin", "preview": true}
save_flow {"name": "login-admin", "drop": [3, 4], "checks": [{"url_contains": "/painel"}, {"text_visible": "Bem-vinda"}], "params": {"email": "qa@x.dev"}}
run_saved_flow {}
run_saved_flow {"name": "login-admin", "params": {"email": "outra@x.dev"}}
```
- O Bento já captura o código de cada ação desde o último `save_flow`: não reenvie código. `preview: true` lista os passos numerados; `drop` tira os errados.
- `checks` (até 5, uma chave cada: `url_contains`, `text_visible`, `text_hidden`): sem eles, ok só quer dizer que nada deu erro.
- `params` troca o valor digitado por um parâmetro. Senhas vêm de `.bento/segredos.env` (CHAVE=valor) e nunca ficam no arquivo.
- `name`: minúsculas, números e hífen. Fica em `.bento/fluxos/<name>.flow.js`.
- Falhou: conserte só aquele passo; não refaça o fluxo inteiro na mão.

## Chamadas prontas: gravar
```json
prepare_recording {}
browser_start_video {"size": {"width": 1280, "height": 720}, "cursor": true}
browser_video_show_actions {}
browser_video_chapter {"title": "Login", "description": "Entrar como admin"}
browser_stop_video {}
finish_recording {"title": "Login do admin", "size": {"width": 1280, "height": 720}, "steps": ["Login", "Painel"]}
finish_recording {"title": "Cadastro", "steps": [{"id": "p1", "label": "Formulário", "image": ".bento/gravacoes/form.png"}]}
check_video {"size": {"width": 1280, "height": 720}}
convert_video_to_gif {"video": ".bento/gravacoes/fluxo.webm", "fps": 8, "width": 960}
```
1. `prepare_recording` devolve o `size` real da janela e avisa de janela minúscula ou várias abas. Passe esse `size` ao `browser_start_video`, com `cursor: true`.
2. `browser_video_show_actions` e um `browser_video_chapter` por etapa.
3. `browser_stop_video` e, logo depois (nunca em paralelo), `finish_recording` com `title`, `steps` e o mesmo `size`: confere o vídeo, gera o GIF ao lado e desenha o fluxo no Quadro.

## Limites
- Vídeo vazio volta como erro; página menor que o vídeo, imagem parada ou resolução diferente voltam em `warnings`.
- `steps` até 24, texto (≤ 80) ou `{id, label, image}`; vídeos ficam em `.bento/gravacoes`, e `video` padrão é o mais novo de lá.
- O projeto tem e2e próprio: o fluxo salvo é a conferência rápida da aba; a prova que o projeto pede vem do comando de teste dele.
- `convert_video_to_gif`: `fps` 1 a 15 (padrão 8), `width` 160 a 1920 (padrão 960); vídeo e GIF dentro da pasta da aba.

## Não faça
- Navegar passo a passo um fluxo que já tem `run_saved_flow`.
- Salvar fluxo sem `checks` quando ele vai provar algo.
- Gravar sem `prepare_recording`, com `size` chutado, ou abrir aba nova depois do start (sai com outro tamanho).
- Gerar GIF e desenhar o Quadro em chamadas separadas quando `finish_recording` faz tudo.
