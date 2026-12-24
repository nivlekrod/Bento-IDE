import { programName } from '../../../shared/programName';
import { isCommandSessionOf } from './TabSessions';

/**
 * Regras da volta depois de reiniciar o computador (inspiradas no tmux-resurrect/continuum):
 * o Bento só restaura quando o tmux sumiu inteiro, nunca mexe em sessão que já existe e nada roda
 * de novo sozinho sem a marca "Religar sozinho" e sem passar por `canAutoRestart`.
 */

/** Um comando do histórico da aba, como a restauração enxerga. */
export interface RestorableCommand {
  readonly id: string;
  readonly command: string;
  readonly cwd: string;
  readonly status: string;
  /** "Religar sozinho": volta a rodar sem clique depois de reiniciar o computador. */
  readonly autoRestart?: boolean;
  /** `terminal`: digitado no terminal comum da aba (R71); ausente = comando do Claude. */
  readonly origin?: string;
}

/** Status de quem ficou rodando quando o app fechou (o fim nunca chegou). */
export const RUNNING_STATUS = 'rodando';
/** Rodando quando o computador desligou: aparece em "Interrompidos pelo desligamento". */
export const SHUTDOWN_STATUS = 'desligado';
/** Rodando quando o app fechou sem desligar o PC: o Bento perdeu o fim (o comando pode ter seguido). */
export const LOST_STATUS = 'fim';

/**
 * Houve reinício: há abas no registro e nenhuma sessão tmux do Bento (o servidor tmux morreu com o
 * PC). Fechar e abrir o app não conta: as sessões ficam vivas.
 */
export function wasRebooted(tabCount: number, sessionNames: ReadonlyArray<string>): boolean {
  return tabCount > 0 && !sessionNames.some((name) => name.startsWith('bento_'));
}

/** Comandos que estavam rodando e nunca tiveram fim registrado. */
export function interruptedCommands<T extends RestorableCommand>(records: ReadonlyArray<T>): T[] {
  return records.filter((record) => record.status === RUNNING_STATUS);
}

/**
 * Quem fecha o status na abertura. Sem reinício, comando do terminal comum que ficou `rodando` segue
 * rodando no shell vivo (o tmux não morreu): fica como está até o fim chegar. Com reinício, todos.
 */
export function commandsToSettle<T extends RestorableCommand>(records: ReadonlyArray<T>, rebooted: boolean): T[] {
  return interruptedCommands(records).filter((record) => rebooted || record.origin !== 'terminal');
}

/**
 * Programas que nunca religam sozinhos: privilégio, apagar ou sobrescrever, disco, processos e
 * shells que rodariam texto que o Bento não vê.
 */
const DANGEROUS_PROGRAMS = new Set([
  'sudo', 'su', 'doas', 'pkexec', 'rm', 'rmdir', 'unlink', 'shred', 'dd', 'truncate', 'mv', 'chmod', 'chown',
  'fdisk', 'parted', 'wipefs', 'kill', 'pkill', 'killall', 'reboot', 'shutdown', 'poweroff', 'halt',
  'sh', 'bash', 'zsh', 'fish', 'eval', 'exec', 'xargs', 'source', '.', 'ssh', 'scp', 'rsync',
  // PowerShell e cmd, com os apelidos.
  'remove-item', 'ri', 'del', 'erase', 'rd', 'move-item', 'mi', 'move', 'rename-item', 'rni', 'ren', 'set-content', 'clear-content', 'clc', 'out-file',
  'stop-process', 'spps', 'taskkill', 'stop-service', 'stop-computer', 'restart-computer', 'diskpart', 'reg', 'sc', 'runas',
  'cmd', 'powershell', 'pwsh', 'wsl', 'invoke-expression', 'iex', 'invoke-command', 'icm', 'start-process', 'saps', 'start', 'foreach-object', 'foreach', '%', 'where-object', '?'
]);

/**
 * Palavras de efeito que não se repete sem estrago: migration, deploy, push, drop, mkfs, publicar,
 * apagar, resetar, aplicar (`terraform apply`), seed, upgrade/downgrade (alembic) e afins.
 */
const DANGEROUS_WORDS = /mkfs|migrat|deploy|push|drop|publish|release|destroy|delete|truncate|purge|prune|reset|rollback|upgrade|downgrade|seed|apply|wipe|format|clean/i;
/** Subcomandos que apagam ou matam (`docker rm`, `docker kill`, `kubectl delete`). */
const DANGEROUS_SUBCOMMANDS = new Set(['rm', 'rmi', 'kill', 'del']);
const SEGMENT_SPLIT = /&&|\|\||[;|&\n]/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*$/;
/** Redirecionamentos que não gravam arquivo. */
const HARMLESS_REDIRECTS = /\d?>\s*(?:\/dev\/null|\$null)|\d?>&\d|&>\s*\/dev\/null/g;

function dangerousSegment(segment: string): boolean {
  const all = segment.trim().split(/\s+/).filter((word) => word.length > 0);
  const words = all.slice(Math.max(0, all.findIndex((word) => !ENV_ASSIGNMENT.test(word))));
  return DANGEROUS_PROGRAMS.has(programName(words[0] ?? '').toLowerCase()) || words.some((word) => DANGEROUS_SUBCOMMANDS.has(word) || DANGEROUS_WORDS.test(word));
}

/**
 * Pode religar sozinho? Lista de recusa, na dúvida recusa: `sudo`/`su`, `rm`/`mv`/`dd`/`mkfs`,
 * `kill`, shells e `eval`/`xargs` (texto que o Bento não vê), migration, deploy, push, drop,
 * publish, reset, seed, apply e afins; subcomando (`$(...)`, crase), redirecionamento que grava
 * arquivo e comando com segredo trocado (`<segredo:CHAVE>`, rodaria o texto errado).
 * Servidor de dev e watcher (`npm run dev`, `yarn watch`, `docker compose up`) passam.
 */
export function canAutoRestart(command: string): boolean {
  const cleaned = command.replace(HARMLESS_REDIRECTS, ' ').trim();
  if (cleaned.length === 0 || /<segredo:|[`<>]|\$\(/.test(cleaned)) {
    return false;
  }
  return !cleaned.split(SEGMENT_SPLIT).some(dangerousSegment);
}

/** Pode rodar de novo com um clique: só não pode ter segredo trocado (o texto guardado não é o original). */
export function canRerun(command: string): boolean {
  return command.trim().length > 0 && !command.includes('<segredo:');
}

/** Os que religam sozinhos: marcados por comando e aceitos por `canAutoRestart`, sempre os dois. */
export function autoRestartable<T extends RestorableCommand>(records: ReadonlyArray<T>): T[] {
  return records.filter((record) => record.autoRestart === true && canAutoRestart(record.command));
}

/** Sessões da aba com tela para guardar: o terminal comum e os de comando (o Claude volta pela conversa). */
export function snapshotSessionsOfTab(tabSessionName: string, names: ReadonlyArray<string>): string[] {
  return names.filter((name) => name === tabSessionName || isCommandSessionOf(tabSessionName, name));
}
