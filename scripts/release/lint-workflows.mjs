// actionlint em Docker, versão fixa. Em Node para o caminho da pasta valer no Windows e no Linux.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const { status, error } = spawnSync('docker', ['run', '--rm', '-v', `${root}:/repo`, '-w', '/repo', 'rhysd/actionlint:1.7.12', '-no-color'], {
  stdio: 'inherit',
  windowsHide: true
});
if (error) console.error(`Docker não rodou: ${error.message}`);
process.exit(status ?? 1);
