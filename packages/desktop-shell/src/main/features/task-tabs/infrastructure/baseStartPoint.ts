import { type GitRunner } from '../../../shared/gitRunner';
import { refExists } from './gitRepoQueries';

/** Tempo do `git fetch` da base: VPN ou servidor fora do ar não seguram a criação da aba. */
export const BASE_FETCH_TIMEOUT_MS = 8000;

/** Ponto de partida da worktree e, quando a base do servidor não pôde ser atualizada, o aviso. */
export interface BaseStartPoint {
  readonly ref: string;
  readonly notice?: string;
}

interface RemoteBranch {
  readonly remote: string;
  readonly branch: string;
}

type FetchOutcome = 'updated' | 'missing' | 'unreachable';

/** Sem prompt de senha, de host do ssh nem do gerenciador de credenciais: falha rápido e o Bento avisa. */
const FETCH_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never' };

async function fetchBranch(git: GitRunner, repoDir: string, target: RemoteBranch): Promise<FetchOutcome> {
  const refspec = `+refs/heads/${target.branch}:refs/remotes/${target.remote}/${target.branch}`;
  try {
    await git(repoDir, ['fetch', '--no-tags', '--quiet', target.remote, refspec], {
      timeout: BASE_FETCH_TIMEOUT_MS,
      env: FETCH_ENV
    });
    return 'updated';
  } catch (error: unknown) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? '');
    return /couldn't find remote ref/i.test(stderr) ? 'missing' : 'unreachable';
  }
}

async function listRemotes(git: GitRunner, repoDir: string): Promise<string[]> {
  const output = await git(repoDir, ['remote']).catch(() => '');
  return output.split('\n').map((remote) => remote.trim()).filter((remote) => remote.length > 0);
}

/** `origin/desenvolvimento` quando `origin` é um remoto do repositório; senão null. */
function splitRemote(base: string, remotes: ReadonlyArray<string>): RemoteBranch | null {
  const slash = base.indexOf('/');
  const remote = slash > 0 ? base.slice(0, slash) : '';
  return remotes.includes(remote) && slash < base.length - 1 ? { remote, branch: base.slice(slash + 1) } : null;
}

async function staleNotice(git: GitRunner, repoDir: string, ref: string): Promise<string> {
  const copy = (await git(repoDir, ['log', '-1', '--format=%h de %cs', ref]).catch(() => '')).trim();
  const remote = ref.split('/')[0] ?? 'origin';
  return `Base do servidor sem atualizar: ${remote} não respondeu (VPN ou servidor fora do ar); usando a cópia local de ${ref}${copy ? ` (commit ${copy})` : ''}. Atualize (git pull) na aba quando o servidor voltar.`;
}

/** Até 5 branches (locais e remotas) com nome parecido com a base pedida. */
async function similarBranches(git: GitRunner, repoDir: string, base: string): Promise<string[]> {
  const output = await git(repoDir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes']).catch(() => '');
  const names = output.split('\n').map((name) => name.trim()).filter((name) => name.length > 0 && !name.endsWith('/HEAD'));
  const wanted = (base.split('/').pop() ?? base).toLowerCase();
  const stem = wanted.slice(0, 4);
  const similar = names.filter((name) => {
    const last = (name.split('/').pop() ?? name).toLowerCase();
    return last.includes(wanted) || wanted.includes(last) || (stem.length >= 3 && last.startsWith(stem));
  });
  return (similar.length > 0 ? similar : names).slice(0, 5);
}

async function notFound(git: GitRunner, repoDir: string, base: string, remotes: ReadonlyArray<string>): Promise<Error> {
  const where = remotes.length > 0 ? `nem local nem em ${remotes.join(', ')}` : 'local; o repositório não tem remoto';
  const similar = await similarBranches(git, repoDir, base);
  const hint = similar.length > 0 ? ` Branches parecidas: ${similar.join(', ')}.` : '';
  return new Error(`Base "${base}" não encontrada (${where}).${hint} Use uma delas em base (do servidor: "origin/<branch>").`);
}

/**
 * Branch de origem de uma worktree. Aceita a local (`develop`) e a do servidor (`origin/develop`).
 * A do servidor é atualizada antes (`git fetch` curto, sem prompt); se o servidor não responde, segue
 * com a cópia que já existe e devolve o aviso. Nunca cai silenciosamente em outra branch.
 */
export async function resolveBaseStartPoint(git: GitRunner, repoDir: string, base: string): Promise<BaseStartPoint> {
  if (base.startsWith('-') || base.includes('..')) {
    throw new Error(`Nome de base inválido: "${base}".`);
  }
  const remotes = await listRemotes(git, repoDir);
  const explicit = splitRemote(base, remotes);
  if (!explicit && (await refExists(git, repoDir, `refs/heads/${base}`))) {
    return { ref: base };
  }
  const candidates = explicit ? [explicit] : remotes.map((remote) => ({ remote, branch: base }));
  for (const target of candidates) {
    const outcome = await fetchBranch(git, repoDir, target);
    const ref = `${target.remote}/${target.branch}`;
    if (outcome !== 'missing' && (await refExists(git, repoDir, `refs/remotes/${ref}`))) {
      return outcome === 'unreachable' ? { ref, notice: await staleNotice(git, repoDir, ref) } : { ref };
    }
  }
  throw await notFound(git, repoDir, base, remotes);
}
