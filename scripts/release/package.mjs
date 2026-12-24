// Gera o pacote deste sistema sem publicar nada (a versão vem de BENTO_VERSION; fora do CI, 0.0.0-local).
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const version = process.env.BENTO_VERSION || '0.0.0-local';
const builder = path.join(path.dirname(createRequire(import.meta.url).resolve('electron-builder/package.json')), 'cli.js');
const { status, error } = spawnSync(
  process.execPath,
  [builder, '--linux', 'AppImage', '--publish', 'never', `-c.extraMetadata.version=${version}`],
  { cwd: path.join(root, 'packages/desktop-shell'), stdio: 'inherit', windowsHide: true }
);
if (error) console.error(`electron-builder não rodou: ${error.message}`);
process.exit(status ?? 1);
