import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { linuxOnly, testProgramLookup, windowsOnly } from '@bento/test-support';
import { createProgramLookup } from './programLookup';

const HOME = 'C:\\Users\\João Silva';
const ENV = {
  Path: `"C:\\Meus Programas";.;C:\\Windows\\System32;${HOME}\\AppData\\Local\\Microsoft\\WindowsApps`,
  APPDATA: `${HOME}\\AppData\\Roaming`,
  LOCALAPPDATA: `${HOME}\\AppData\\Local`,
  ProgramFiles: 'C:\\Program Files',
  'ProgramFiles(x86)': 'C:\\Program Files (x86)'
};
const NPM = `${HOME}\\AppData\\Roaming\\npm`;
const PACKAGE = `${NPM}\\node_modules\\@anthropic-ai\\claude-code`;

/** Atalho que o npm grava: o alvo de verdade é a última linha. */
const npmShim = (target: string): string => `@ECHO off\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\nendLocal & "%_prog%"  "%dp0%\\${target}" %*\r\n`;

/** Windows de mentira: só o começo de cada arquivo importa; arquivo que não abre não aparece. */
function lookup(files: Record<string, string>, env: Record<string, string | undefined> = ENV) {
  return createProgramLookup('win32', env, HOME, async (file, bytes) => files[file]?.slice(0, bytes) ?? null);
}

describe('procurar um programa no Windows', () => {
  it('o .exe do PATH vem antes do instalado na pasta do usuário', async () => {
    const files = { 'C:\\Meus Programas\\claude.exe': 'MZ..', [`${HOME}\\.local\\bin\\claude.exe`]: 'MZ..' };
    expect(await lookup(files).find('claude')).toBe('C:\\Meus Programas\\claude.exe');
  });

  it('fora do PATH: instalador oficial, npm, WinGet e Program Files', async () => {
    const places = [`${HOME}\\.local\\bin\\claude.exe`, `${NPM}\\claude.exe`, `${HOME}\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe`, `${HOME}\\AppData\\Local\\Programs\\claude\\claude.exe`, 'C:\\Program Files (x86)\\claude\\claude.exe'];
    for (const place of places) {
      expect(await lookup({ [place]: 'MZ..' }).find('claude'), place).toBe(place);
    }
    expect(await lookup({ [places[0] as string]: 'MZ..' }, {}).find('claude')).toBe(places[0]);
  });

  it('atalho .cmd nunca é devolvido: vale o programa para onde ele aponta', async () => {
    const native = { [`${NPM}\\claude.cmd`]: npmShim('node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe'), [`${PACKAGE}\\bin\\claude.exe`]: 'MZ..' };
    expect(await lookup(native).find('claude')).toBe(`${PACKAGE}\\bin\\claude.exe`);
    const script = { [`${NPM}\\claude.cmd`]: npmShim('node_modules\\@anthropic-ai\\claude-code\\cli.js'), [`${PACKAGE}\\cli.js`]: '#!/usr/bin/env node' };
    expect(await lookup(script).find('claude')).toBe(`${PACKAGE}\\cli.js`);
    const pnpm = { 'C:\\Meus Programas\\claude.cmd': '@"%~dp0\\..\\global\\claude.exe" %*', 'C:\\global\\claude.exe': 'MZ..' };
    expect(await lookup(pnpm).find('claude')).toBe('C:\\global\\claude.exe');
  });

  it('ignora o que não abre: .exe de mentira do npm, atalho da loja, atalho sem alvo e pasta relativa', async () => {
    const placeholder = { [`${NPM}\\claude.cmd`]: npmShim('node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe'), [`${PACKAGE}\\bin\\claude.exe`]: 'echo "instale de novo"' };
    expect(await lookup(placeholder).find('claude')).toBeNull();
    expect(await lookup({ [`${NPM}\\claude.cmd`]: '@echo oi', '.\\claude.exe': 'MZ..', 'claude.exe': 'MZ..' }).find('claude')).toBeNull();
  });
});

describe('procurar um programa nesta máquina', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
  });

  windowsOnly('pasta com acento e o .exe de verdade').it('acha o programa atrás do atalho e ele roda', async () => {
    const home = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'bento-programa-')), 'João & Cia');
    dirs.push(path.dirname(home));
    const bin = path.join(home, 'AppData', 'Roaming', 'npm');
    await fs.mkdir(path.join(bin, 'node_modules'), { recursive: true });
    await fs.writeFile(path.join(bin, 'claude.cmd'), npmShim('node_modules\\claude.exe'));
    await fs.copyFile(process.execPath, path.join(bin, 'node_modules', 'claude.exe'));
    const found = await testProgramLookup({}, home).find('claude');
    expect(found).toBe(path.join(bin, 'node_modules', 'claude.exe'));
    expect(execFileSync(found ?? '', ['--version'], { encoding: 'utf-8' }).trim()).toBe(process.version);
  });

  linuxOnly('which e o bit de execução').it('Linux: o do PATH; sem ele, a pasta do usuário', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-programa-'));
    dirs.push(home);
    const programs = testProgramLookup({}, home);
    expect(await programs.find('sh')).toMatch(/\/sh$/);
    expect(await programs.find('programa-que-nao-existe')).toBeNull();
  });
});
