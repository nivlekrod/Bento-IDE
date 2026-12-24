# System design do Bento (visual)

Regras visuais que a Heloysa aprovou. Vale para telas, modais e botões novos.

## Ideia geral
- Estilo inspirado no tmux: linhas finas, tudo compacto, parecendo menor e mais simples.
- Sem cara de "feito por IA": nada de chips coloridos, badges, ícones decorativos ou textos de status desnecessários. Avisos só quando mudam o que a pessoa faz (ex.: "use ↺ para reiniciar" só depois de mudar algo).

## Tipografia
- Fonte do app em tudo, inclusive nos cabeçalhos estilo tmux: `"Inter", "Ubuntu", system-ui, sans-serif` (`renderer/styles.css`).
- Não usar fonte monoespaçada em cabeçalho nem em texto de interface. Mono só para código, nomes de ferramentas, comandos e caminhos.
- Tamanhos: `text-[11px]` para texto e cabeçalhos, `text-[12px]` para títulos de bloco, `text-[10.5px]` para listas técnicas em mono. Peso `font-medium` (evitar `font-semibold`/negrito).
- Rótulos em português, com a primeira letra maiúscula ("Ferramentas", "Servidores MCP do Claude do Bento").

## Cores
- Fundo da tela e dos modais: `#181a1f`. Cabeçalho e blocos internos: `#1b1d23`.
- Bordas: `white/[0.08]`; a borda externa do modal pode ser `white/[0.14]`.
- Texto: `zinc-100` (títulos), `zinc-400` (descrição), `zinc-500` (secundário).
- Destaque: violeta (`violet-300` no bloco do cabeçalho, `violet-400/70` em chave ligada, bolinha `violet-300`). Erro: `rose-300`.

## Modais (padrão "status line")
- Referências: Central de Agentes (`AgentsCenterModal.tsx`), Ferramentas (`ToolsSettingsModal.tsx`) e Code Review (`DiffReviewModal.tsx`).
- Fiscalizado em parte pelo FF-15 (`tests/fitness/design-system.fitness.spec.ts`).
- Cabeçalho de `h-7`, como uma barra do tmux: bloco violeta à esquerda com o nome da tela, texto curto de contexto ao lado e `✕` à direita. Mesma fonte do app (ver Tipografia).
- Caixa externa `rounded-md` com borda fina; dentro, blocos arredondados (`rounded-md`, borda `white/[0.08]`, fundo `#1b1d23`).
- Fecha com Esc e com clique fora.

## Controles
- Botões de ícone `h-6 w-6`, `rounded-md`, borda `white/[0.08]`, fundo `white/[0.04]`, hover `white/[0.09]`; ícones lucide em `size 12`, `strokeWidth 1.6`.
- Barra de abas: abas, "+" e botões (Terminal, Navegador, Agentes, Recursos, Skills, Quadro, CLI, Modificados, branches) são segmentos retos da altura toda da barra (`h-9`), separados por linha fina `white/[0.08]` (`BAR_SEGMENT` e `BAR_SEGMENT_TONES` em `shared/ui/barSegment.ts`, `ToolbarButton` para ícone + nome). A altura inteira é a área de clique. Aba ativa: fundo `#181a1f` com linha violeta de 2px no topo; tela aberta pelo botão: violeta com a mesma linha (o botão alterna, ex.: Quadro). → FF-15
- Bloco das branches da aba: com várias worktrees ou texto comprido começa recolhido (só o ícone); clicar abre e fecha.
- Alvo de clique de ~32 px sem aumentar o visual: área transparente em volta (`HIT_AREA_ICON`/`HIT_AREA_SMALL`/`HIT_AREA_GUTTER` em `shared/ui/hitArea.ts`) e `gap-2` entre botões vizinhos para não clicar no errado; foco por teclado com `FOCUS_RING` (violeta). Linha de lista clicável inteira; botões dentro dela não propagam o clique.
- Hover instantâneo: realce de fundo/cor/opacidade sem `transition-*` (a animação de 150 ms parece atraso). Só movimento de estado (chave, seta que gira) pode animar. → FF-27
- Chave liga/desliga pequena (`h-4 w-7`), sem texto "ligado/desligado" ao lado.
- Indicador de novidade = bolinha de 6px no canto do ícone (ex.: globo do navegador), sem número nem texto.
- Chip "Skills": verde (`tone: success`) com as skills do Bento em dia no projeto; bolinha violeta quando falta alguma ou há atualização. A pergunta de instalar é um popover sob o chip, que esconde a view do Theia (com foto) enquanto aberto.
- Aviso de versão nova: só o ↺ do Claude fica laranja (`tone: warning`), com a dica "Bento vX pronto. Clique para reiniciar…" (no Portable do Windows, "Bento vX disponível. Clique para abrir a página de download."); nada de chip na barra da janela. A versão que roda vai no cabeçalho de Ferramentas.
- Lembretes: ícone de etiqueta (bolinha violeta com algum aberto); menu com os abertos, "Concluídos (n)" recolhido e o campo "Novo lembrete"; clicar abre o lembrete inteiro (título, texto, Salvar, Concluir/Reabrir, Ver no Quadro, Remover). No Quadro, cada lembrete é um post-it amarelo na moldura "Lembretes"; concluído fica riscado e apagado.
