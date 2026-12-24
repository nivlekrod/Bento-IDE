// O Volar (Vue) procura o TypeScript em `<appRoot>/extensions/node_modules/typescript`, como no
// VS Code; no Theia o appRoot é esta pasta. Em dev aponta para o TypeScript que já vem na extensão
// de TypeScript embutida (o AppImage copia o mesmo, ver electron-builder.yml).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(appDir, 'plugins/vscode.typescript-language-features/extension/deps/typescript');
const target = path.join(appDir, 'extensions/node_modules/typescript');

if (!fs.existsSync(path.join(source, 'lib/typescript.js'))) {
  throw new Error(`TypeScript da extensão não encontrado em ${source}. Rode o download:plugins.`);
}
fs.mkdirSync(path.dirname(target), { recursive: true });
await fs.promises.rm(target, { recursive: true, force: true });
fs.symlinkSync(source, target, 'dir');
