// Confere o AppImage gerado antes de qualquer publicação: o que a Release vai subir precisa estar
// completo e abrir. Roda no CI (a cada push) e na Release, com os mesmos passos. Uso:
//   node scripts/release/verify-package.mjs [versão esperada]    (sem ela, a de BENTO_VERSION)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DIST = path.join(ROOT, 'packages/desktop-shell/dist');
const UNPACKED = path.join(DIST, 'linux-unpacked');
const RESOURCES = path.join(UNPACKED, 'resources');
const expected = process.argv[2] || process.env.BENTO_VERSION || '0.0.0-local';
const failures = [];

function check(ok, message) {
  console.log(`${ok ? 'ok   ' : 'FALHA'} ${message}`);
  if (!ok) failures.push(message);
}

function exists(relative) {
  return fs.existsSync(path.join(RESOURCES, relative));
}

/** Electron do pacote como Node: o mesmo runtime que o app usa para o Theia e o MCP. */
function packagedNode(args, timeout = 60_000) {
  return execFileSync(path.join(UNPACKED, 'bento-ide'), args, {
    cwd: UNPACKED,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf-8',
    timeout,
    stdio: ['ignore', 'pipe', 'pipe']
  });
}

// 1. Arquivos que a Release publica e o updater lê.
const appImage = path.join(DIST, 'Bento-IDE.AppImage');
const manifestPath = path.join(DIST, 'latest-linux.yml');
check(fs.existsSync(appImage) && fs.statSync(appImage).size > 50_000_000, 'Bento-IDE.AppImage existe (> 50 MB)');
const manifest = fs.existsSync(manifestPath) ? fs.readFileSync(manifestPath, 'utf-8') : '';
check(new RegExp(`^version: ${expected.replace(/\./g, '\\.')}$`, 'm').test(manifest), `latest-linux.yml com version ${expected}`);
check(/^path: Bento-IDE\.AppImage$/m.test(manifest), 'latest-linux.yml aponta para Bento-IDE.AppImage');
if (fs.existsSync(appImage)) {
  const sha = createHash('sha512').update(fs.readFileSync(appImage)).digest('base64');
  check(manifest.includes(`sha512: ${sha}`), 'sha512 do latest-linux.yml bate com o AppImage (senão o updater recusa)');
}

// 2. O que o main procura dentro do pacote (docs/distribuicao.md).
const update = exists('app-update.yml') ? fs.readFileSync(path.join(RESOURCES, 'app-update.yml'), 'utf-8') : '';
check(/owner: helxysa/.test(update) && /repo: Bento-IDE/.test(update), 'app-update.yml aponta para helxysa/Bento-IDE');
check(exists('theia/lib/backend/main.js'), 'Theia empacotado em resources/theia/lib');
check(exists('theia/extensions/node_modules/typescript/package.json'), 'TypeScript do Volar em theia/extensions');
check(exists('app.asar.unpacked/node_modules/@playwright/mcp/cli.js'), 'MCP do Playwright fora do asar');
check(exists('skills/catalog.json') && exists('skills/bento-abas/SKILL.md'), 'Catálogo de skills do Bento em resources/skills');
const plugins = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/ide-workbench/app-browser/package.json'), 'utf-8')).theiaPlugins ?? {});
const missing = plugins.filter((id) => !exists(path.join('theia/plugins', id)));
check(missing.length === 0, `extensões do editor no pacote (${plugins.length})${missing.length ? `: faltam ${missing.join(', ')}` : ''}`);

// 3. Abre de verdade, sem janela: dependências do main e o backend do Theia.
try {
  const report = JSON.parse(
    packagedNode([
      '-e',
      `const p=require('path').resolve('resources/app.asar');const fs=require('fs');
       for (const m of ['zod','diff','electron-updater']) require.resolve(m,{paths:[p]});
       console.log(JSON.stringify({version: JSON.parse(fs.readFileSync(p+'/package.json','utf-8')).version, main: fs.existsSync(p+'/out/main/index.js')}));`
    ])
  );
  check(report.version === expected, `versão dentro do app ${report.version} (esperada ${expected})`);
  check(report.main, 'main do app (out/main/index.js) dentro do asar');
  check(true, 'zod, diff e electron-updater resolvem dentro do asar');
} catch (error) {
  check(false, `dependências do main dentro do asar: ${String(error.stderr || error.message).slice(0, 300)}`);
}
try {
  const help = packagedNode(['resources/theia/lib/backend/main.js', '--help']);
  check(/workspace-directories/.test(help), 'backend do Theia carrega com o Electron do pacote');
} catch (error) {
  check(false, `backend do Theia não carregou: ${String(error.stderr || error.message).slice(0, 300)}`);
}

if (failures.length > 0) {
  console.error(`\n${failures.length} falha(s): nada é publicado.`);
  process.exit(1);
}
console.log('\nPacote conferido.');
