// Dois Portables abertos juntos: o segundo não pode apagar os arquivos do primeiro. Sem janela.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Roda dentro do primeiro: avisa que abriu, espera o segundo ir embora e conta o que sobrou da própria pasta.
const FIRST = `
const fs = require('node:fs');
const path = require('node:path');
const folder = path.dirname(process.execPath);
const count = () => fs.readdirSync(folder, { recursive: true }).length;
const [, , opened, closed, answer] = process.argv;
const before = count();
fs.writeFileSync(opened, folder);
const timer = setInterval(() => {
  if (!fs.existsSync(closed)) return;
  clearInterval(timer);
  fs.writeFileSync(answer, JSON.stringify({ folder, before, after: count() }));
}, 200);
`;

/** `openSecond` abre e fecha o segundo Portable; devolve quantos arquivos o primeiro tinha antes e depois. */
export async function openPortableTwice(portable, work, openSecond) {
  const [script, opened, closed, answer] = ['primeiro.cjs', 'abriu', 'fechou', 'primeiro.json'].map((name) => path.join(work, name));
  fs.writeFileSync(script, FIRST);
  const first = spawn(portable, [script, opened, closed, answer], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', windowsHide: true });
  const exited = new Promise((resolve) => first.once('exit', resolve));
  for (let second = 0; second < 120 && !fs.existsSync(opened); second += 1) await new Promise((resolve) => setTimeout(resolve, 1000));
  try {
    await openSecond();
  } finally {
    fs.writeFileSync(closed, '');
  }
  await exited;
  return JSON.parse(fs.readFileSync(answer, 'utf8'));
}
