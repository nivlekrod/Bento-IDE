import { programName } from '../../../shared/programName';

/**
 * Regras do espelho de comandos: o que conta como "só leitura" (não abre terminal, a menos que a
 * pessoa peça) e o nome curto da aba do terminal. Na dúvida, o comando é espelhado.
 */

const READ_ONLY_PROGRAMS = new Set([
  'ls', 'cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'pwd', 'echo', 'printf', 'wc', 'which',
  'whereis', 'type', 'stat', 'file', 'tree', 'du', 'df', 'realpath', 'readlink', 'basename', 'dirname',
  'date', 'id', 'whoami', 'uname', 'sort', 'uniq', 'cut', 'tr', 'diff', 'cmp', 'jq', 'true', 'false',
  'test', '[', 'cd', 'nl', 'column', 'less', 'more',
  // PowerShell e cmd, sem os apelidos que no POSIX são outro programa.
  'get-childitem', 'gci', 'get-content', 'gc', 'get-item', 'gi', 'get-location', 'get-command', 'gcm', 'get-date', 'get-process',
  'set-location', 'sl', 'test-path', 'resolve-path', 'select-string', 'sls', 'select-object', 'sort-object', 'measure-object',
  'format-table', 'format-list', 'out-string', 'write-output', 'write-host', 'findstr'
]);

const READ_ONLY_GIT = new Set([
  'status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'blame', 'describe', 'shortlog', 'reflog', 'grep', 'cat-file', 'ls-tree'
]);

/** `find` que grava ou roda algo. */
const FIND_WRITES = /\s-(delete|exec|execdir|ok|okdir|fprint|fprintf|fls)\b/;
/** Redirecionamentos que não gravam nada. */
const HARMLESS_REDIRECTS = /\s*(\d?>\s*(?:\/dev\/null|\$null)|\d?>&\d|&>\s*\/dev\/null)/g;
const SEGMENT_SPLIT = /&&|\|\||[;|\n]/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*$/;
const CHANGES_FOLDER = new Set(['cd', 'set-location', 'sl']);
const SUBCOMMAND = /^[a-z][a-z0-9:_-]{0,24}$/;
const MAX_TITLE = 40;

function words(segment: string): string[] {
  const all = segment.trim().replace(/^&\s*/, '').split(/\s+/).filter((word) => word.length > 0);
  const firstReal = all.findIndex((word) => !ENV_ASSIGNMENT.test(word));
  return firstReal < 0 ? [] : all.slice(firstReal);
}

const GIT_LISTINGS = new Set(['branch', 'tag', 'stash', 'worktree', 'remote']);

/** Só a listagem: `git branch`, `git tag -l`, `git stash list`, `git worktree list`, `git remote -v`. */
function readOnlyListing(sub: string, rest: ReadonlyArray<string>): boolean {
  if ((sub === 'stash' || sub === 'worktree') && !rest.includes('list')) {
    return false;
  }
  return rest.every((arg) => arg === 'list' || arg.startsWith('-')) && !rest.some((arg) => /^-(d|D|m|M|c|C)$|--delete|--move/.test(arg));
}

function readOnlyGit(args: ReadonlyArray<string>): boolean {
  const sub = args.find((arg) => !arg.startsWith('-'));
  if (sub !== undefined && GIT_LISTINGS.has(sub)) {
    return readOnlyListing(sub, args.slice(args.indexOf(sub) + 1));
  }
  return sub !== undefined && READ_ONLY_GIT.has(sub);
}

function readOnlySegment(segment: string): boolean {
  const [first, ...args] = words(segment);
  if (first === undefined) {
    return true;
  }
  const program = programName(first).toLowerCase();
  if (program === 'git') {
    return readOnlyGit(args);
  }
  if (program === 'find') {
    return !FIND_WRITES.test(` ${args.join(' ')}`);
  }
  if (program === 'sed') {
    return !args.some((arg) => arg.startsWith('-i') || arg === '--in-place');
  }
  return READ_ONLY_PROGRAMS.has(program);
}

/** Comando que só lê: todo trecho é de uma lista fechada, sem gravar arquivo nem rodar subcomando. */
export function isReadOnlyCommand(command: string): boolean {
  const cleaned = command.replace(HARMLESS_REDIRECTS, ' ');
  if (/[>`]|\$\(|<</.test(cleaned)) {
    return false;
  }
  return cleaned.split(SEGMENT_SPLIT).every(readOnlySegment);
}

/**
 * Nome da aba do terminal: o programa e, se houver, o subcomando ("npm install", "python",
 * "alembic upgrade"). Pula `cd` e variáveis do começo; nunca leva valores (`=`, caminhos, aspas).
 */
export function commandTitle(command: string): string {
  const segments = command.split(SEGMENT_SPLIT).map(words).filter((list) => list.length > 0);
  const main = segments.find(([first]) => first !== undefined && !CHANGES_FOLDER.has(programName(first).toLowerCase())) ?? segments[0];
  const [first, second] = main ?? [];
  if (first === undefined) {
    return 'comando';
  }
  const program = programName(first).replace(/[^A-Za-z0-9._+-]/g, '');
  const sub = second !== undefined && SUBCOMMAND.test(second) ? ` ${second}` : '';
  return `${program || 'comando'}${sub}`.slice(0, MAX_TITLE);
}
