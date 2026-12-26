// "Estamos na versão mais recente?" Confere, sem mudar nada: o que está só na máquina (não
// commitado ou não enviado), o que a branch tem e a main não, o que já está na main e ainda não
// virou release, e se o CI e a Release do GitHub estão verdes. Uso: yarn release:status
import { execFileSync } from 'node:child_process';

const REPO = 'nivlekrod/Bento-IDE';
/** Fica de fora de propósito (local, nunca vai para o repositório). */
const LOCAL_ONLY = [/^docs\/planos\//];
const git = (...args) => execFileSync('git', args, { encoding: 'utf-8' }).trim();
const lines = (text) => text.split('\n').filter(Boolean);
const pending = [];

function report(ok, message, details = []) {
  console.log(`${ok ? 'ok      ' : 'PENDENTE'} ${message}`);
  for (const detail of details.slice(0, 15)) console.log(`         ${detail}`);
  if (details.length > 15) console.log(`         … e mais ${details.length - 15}`);
  if (!ok) pending.push(message);
}

async function github(path) {
  const response = await fetch(`https://api.github.com/repos/${REPO}${path}`, { headers: { accept: 'application/vnd.github+json' } }).catch(() => null);
  return response?.ok ? response.json() : null;
}

git('fetch', '--quiet', '--tags', 'origin');
const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
console.log(`branch ${branch} · HEAD ${git('rev-parse', '--short', 'HEAD')} · main remota ${git('rev-parse', '--short', 'origin/main')}\n`);

// 1. Só na máquina.
const porcelain = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf-8' });
const dirty = lines(porcelain).map((row) => row.slice(3)).filter((file) => !LOCAL_ONLY.some((rule) => rule.test(file)));
report(dirty.length === 0, dirty.length ? `${dirty.length} arquivo(s) alterado(s) sem commit` : 'nada alterado sem commit (fora o que é só local)', dirty);
const upstream = git('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}');
const unpushed = lines(git('log', '--oneline', `${upstream}..HEAD`));
report(unpushed.length === 0, unpushed.length ? `${unpushed.length} commit(s) sem push em ${upstream}` : `branch igual a ${upstream}`, unpushed);

// 2. Branch x main remota (fluxo fast-forward).
const notOnMain = lines(git('log', '--oneline', 'origin/main..HEAD'));
const mainOnly = lines(git('log', '--oneline', 'HEAD..origin/main'));
report(notOnMain.length === 0, notOnMain.length ? `${notOnMain.length} commit(s) ainda não estão na main` : 'main remota tem tudo da branch', notOnMain);
report(mainOnly.length === 0, mainOnly.length ? `main tem ${mainOnly.length} commit(s) que a branch não tem (sem fast-forward)` : 'branch não está atrás da main', mainOnly);

// 3. Main x última release.
const latestTag = lines(git('tag', '--list', 'v*', '--sort=-v:refname'))[0] ?? null;
// Só documentação não gera versão (paths-ignore do release.yml).
const unreleased = latestTag ? lines(git('log', '--oneline', `${latestTag}..origin/main`, '--', '.', ':(exclude)docs', ':(exclude,glob)**/*.md')) : [];
report(unreleased.length === 0, unreleased.length ? `${unreleased.length} commit(s) na main depois da ${latestTag} (sem release)` : `main = ${latestTag}`, unreleased);

// 4. GitHub: CI do topo da main e a Release publicada.
const mainSha = git('rev-parse', 'origin/main');
const runs = (await github(`/actions/runs?head_sha=${mainSha}`))?.workflow_runs?.filter((run) => run.conclusion !== 'cancelled') ?? null;
if (runs === null) {
  report(false, 'não consegui ler o CI no GitHub (rede?)');
} else {
  const states = runs.map((run) => `${run.name}: ${run.status}${run.conclusion ? ` / ${run.conclusion}` : ''}`);
  report(runs.length > 0 && runs.every((run) => run.conclusion === 'success'), runs.length ? 'CI do topo da main' : 'nenhum CI para o topo da main', states);
}
const release = await github('/releases/latest');
const assets = release?.assets?.map((asset) => asset.name) ?? [];
const missing = ['Bento-IDE.AppImage', 'latest-linux.yml', 'Bento-IDE-Setup.exe', 'latest.yml', 'Bento-IDE-Portable.exe'].filter((name) => !assets.includes(name));
report(release?.tag_name === latestTag && missing.length === 0, `release publicada ${release?.tag_name ?? '?'} (última tag ${latestTag ?? '?'})${missing.length ? `, sem ${missing.join(', ')}` : ''}`);

console.log(pending.length ? `\n${pending.length} pendência(s).` : '\nTudo enviado, na main e publicado.');
