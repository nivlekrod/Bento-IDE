// Confere o instalador do Windows e o Portable com terminais abertos: instalar, atualizar e desinstalar
// não pode encerrar nenhum. Sem janela. Mexe na conta de quem roda, então só no CI.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openPortableTwice } from './portable-pair.mjs';
import { buildSessionProbe } from './session-probe.mjs';
import { rehearseUpdate } from './update-rehearsal.mjs';

if (process.platform !== 'win32' || !process.env.CI) {
  console.error('Instala e desinstala o Bento nesta conta do Windows: só roda no CI.');
  process.exit(1);
}

const DIST = path.resolve(import.meta.dirname, '../../packages/desktop-shell/dist');
const SETUP = path.join(DIST, 'Bento-IDE-Setup.exe');
const INSTALLED = path.join(process.env.LOCALAPPDATA, 'Programs', 'bento-ide');
const BENTO = path.join(INSTALLED, 'bento-ide.exe');
const SHORTCUT = path.join(process.env.APPDATA, 'Microsoft/Windows/Start Menu/Programs/Bento IDE.lnk');
const RUNTIME = path.join(process.env.LOCALAPPDATA, 'bento', 'runtime');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bento instalador-'));
const probe = path.join(work, 'probe.cjs');
const failures = [];

function check(ok, message) {
  console.log(`${ok ? 'ok   ' : 'FALHA'} ${message}`);
  if (!ok) failures.push(message);
}

const run = (program, args, env = {}) => execFileSync(program, args, { env: { ...process.env, ...env }, stdio: 'inherit', timeout: 300_000, windowsHide: true });

/** Estado das sessões, visto (ou mudado) por `program`; sem ele, pelo Node. */
function sessions(wanted, program = process.execPath) {
  const answer = path.join(work, 'resposta.json');
  fs.rmSync(answer, { force: true });
  run(program, [probe, path.join(work, 'sock'), answer, ...(wanted ? [wanted] : [])], program === process.execPath ? {} : { ELECTRON_RUN_AS_NODE: '1' });
  const state = JSON.parse(fs.readFileSync(answer, 'utf8'));
  if (state.error) throw new Error(state.error);
  return state;
}

/** O desinstalador se copia para outra pasta e devolve na hora. */
async function uninstall() {
  run(path.join(INSTALLED, 'Uninstall bento-ide.exe'), ['/S']);
  for (let second = 0; second < 90 && (fs.existsSync(INSTALLED) || fs.existsSync(SHORTCUT)); second += 1) await new Promise((resolve) => setTimeout(resolve, 1000));
  check(!fs.existsSync(INSTALLED), 'desinstalar tira a pasta do programa');
  check(!fs.existsSync(SHORTCUT), 'desinstalar tira o atalho');
}

const copies = () => (fs.existsSync(RUNTIME) ? fs.readdirSync(RUNTIME) : []);
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

await buildSessionProbe(probe);
run(SETUP, ['/S']);
check(fs.existsSync(BENTO), `instala em silêncio, sem pedir administrador, em ${INSTALLED}`);
check(fs.existsSync(SHORTCUT), 'o menu Iniciar ganha o atalho "Bento IDE"');

const opened = sessions('bento_instalado', BENTO);
check(opened.sessions.bento_instalado?.length === 1, 'o Bento instalado abre um terminal');
check(opened.service?.startsWith(RUNTIME), `o serviço de sessões roda da cópia (${opened.service})`);

const mark = path.join(INSTALLED, 'marca-do-ensaio');
fs.writeFileSync(mark, '');
run(SETUP, ['--only-open']);
check(fs.existsSync(mark) && same(sessions(), opened), 'o modo que só abre o instalador não instala nada');

const update = await rehearseUpdate({ dist: DIST, config: path.join(INSTALLED, 'resources', 'app-update.yml'), work: path.join(work, 'atualização') });
check(same(update.args, ['--updated', '/S']), `o atualizador acha a versão ${update.version} no latest.yml, baixa e chama o instalador em silêncio`);
run(update.program, update.args);
check(fs.existsSync(BENTO), 'atualizar deixa o programa no lugar');
check(same(sessions(), opened), 'atualizar não encerra o terminal aberto');

const PORTABLE = path.join(DIST, 'Bento-IDE-Portable.exe');
let portable;
const first = await openPortableTwice(PORTABLE, work, () => {
  portable = sessions('bento_portable', PORTABLE);
});
check(first.after === first.before, `abrir outro Portable não apaga os arquivos do primeiro (${first.before} antes, ${first.after} depois)`);
check(!fs.existsSync(first.folder), 'fechado, o Portable apaga a pasta temporária dele');
check(portable.sessions.bento_portable?.length === 1, 'o Portable abre um terminal no mesmo serviço');
check(same(sessions(), portable), 'fechado o Portable, os terminais seguem abertos');

await uninstall();
check(same(sessions(), portable), 'desinstalar não encerra os terminais abertos');
check(copies().length === 1, 'a cópia em uso fica inteira');

sessions('--stop');
run(SETUP, ['/S']);
await uninstall();
check(copies().length === 0, 'sem terminal aberto, desinstalar tira também a cópia');
await fs.promises.rm(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });

if (failures.length > 0) {
  console.error(`\n${failures.length} falha(s): nada é publicado.`);
  process.exit(1);
}
console.log('\nInstalador e Portable conferidos.');
