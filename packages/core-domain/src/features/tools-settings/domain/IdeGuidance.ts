import { type ToolsSettingsDto } from './ToolsSettings';

/**
 * Só o essencial, que vale mesmo sem skill instalada; o passo a passo e as chamadas prontas ficam
 * nas skills do Bento (`resources/skills`, R74), que o Claude só carrega quando o pedido bate.
 */
const IDE_PART =
  'Você está no Bento IDE, com o MCP bento-ide. Para "este arquivo", "isto", "o que selecionei": get_workspace_context ' +
  '(arquivo ativo, cursor, seleção e erros numa chamada). Propor edição: apply_edit (a pessoa aprova no editor e a ' +
  'resposta já traz os erros); se vier pending, check_edit com o edit_id, sem repetir. Detalhes na skill bento-editor.';

const EFFICIENCY_PART =
  'Para gastar menos chamadas: as ferramentas mais usadas do bento-ide já vêm carregadas; as outras, carregue ' +
  'numa busca só as que for usar. Prefira as que fazem várias etapas numa chamada e faça em paralelo o que não depende de outra. ' +
  'Ferramenta do bento-ide ausente: Claude aberto antes do Bento que a traz; peça para reiniciar o Bento ou reabrir o Claude.';

const BROWSER_PART =
  'Páginas: só o bento-browser (a pessoa assiste na aba Navegador), nunca o MCP do playwright nem o Claude in Chrome. ' +
  'App local: open_local_app com a porta (confere o servidor e já abre). Print de página inteira ou em resolução de ' +
  'dispositivo, requisições estáticas e file:// são bloqueados: rolar é scroll_page. bento-browser falhando ou na ' +
  'página de outra aba: browser_here antes de tudo. Detalhes na skill bento-navegador.';

const TEST_PLAN_PART =
  'Passo inicial obrigatório, antes de montar cenários de teste ou usar o bento-browser (navegar custa caro): leia o ' +
  'código antes da página; fluxo já salvo é run_saved_flow (repete sem IA); browser_find no lugar de browser_snapshot; ' +
  'junte passos (browser_fill_form; vários de uma vez com browser_run_code_unsafe); print só como prova para a pessoa, ' +
  'salvo em arquivo; teto de N ações, e chegando nele pare e pergunte. Fluxo explorado que vai ser verificado de novo: ' +
  'save_flow com checks. Detalhes nas skills bento-navegador e bento-fluxos-e-gravacao.';

const LEAN_PART = 'As ações do navegador não devolvem a página: use browser_find ou browser_snapshot quando precisar ver.';

const RECORDING_PART =
  'Gravar: prepare_recording, browser_start_video com o size dele e cursor true, browser_video_chapter a cada etapa, ' +
  'browser_stop_video e finish_recording (GIF e fluxo no Quadro). Detalhes na skill bento-fluxos-e-gravacao.';

const FLOW_PART =
  'Quadro: write_on_board (nota e to-do: format text ou checklist), draw_flow_on_board (fluxo com prints), ' +
  'read_board e erase_from_board, nunca pelo .excalidraw; lembretes: add_reminder. Detalhes na skill bento-quadro.';

const RESOURCES_PART =
  'Antes de subir containers (docker compose up, docker run), consulte list_environment_resources e prefira ' +
  'reaproveitar os que já estão up no projeto; crie novos quando necessário. Detalhes na skill bento-ambiente.';

const TABS_PART =
  'Worktree só por create_worktree (git worktree add pelo Bash é negado); aba nova só quando a pessoa pedir: open_tab (antes, list_tabs mostra as abertas); ' +
  'pesquisa rápida que só devolve texto vai num subagente. Regra do projeto vence a do Bento. Detalhes na skill bento-abas.';

/** Texto do `--append-system-prompt` do Claude do Bento, conforme as ferramentas ligadas. */
export function buildIdeGuidance(settings: ToolsSettingsDto): string {
  const base = [IDE_PART, RESOURCES_PART, TABS_PART, FLOW_PART, EFFICIENCY_PART];
  const lean = settings.browserLean ? [LEAN_PART] : [];
  const parts = settings.browserEnabled ? [...base, BROWSER_PART, TEST_PLAN_PART, ...lean, RECORDING_PART] : base;
  return parts.join(' ');
}
