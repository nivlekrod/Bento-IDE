import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './fitness-helpers';

const MAIN_DETECTION = 'packages/desktop-shell/src/main/features/task-tabs/infrastructure/pythonTerminalEnv.ts';
const THEIA_DETECTION = 'packages/ide-workbench/bento-theia-extension/src/node/tmux-terminal/PythonShellEnv.ts';
const TMUX_ADAPTER = 'packages/desktop-shell/src/main/features/task-tabs/infrastructure/TmuxCliSessionAdapter.ts';
const THEIA_BACKEND = 'packages/ide-workbench/bento-theia-extension/src/node/bento-backend-module.ts';

const read = (rel: string): string => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

/** Strings do primeiro array literal atribuído a uma das constantes `names`. */
function listOf(source: string, names: ReadonlyArray<string>): string[] {
  for (const name of names) {
    const body = new RegExp(`const ${name} = (?:new Set\\()?\\[([^\\]]*)\\]`).exec(source)?.[1];
    if (body !== undefined) {
      return [...body.matchAll(/'([^']+)'/g)].map((match) => match[1] ?? '').sort();
    }
  }
  return [];
}

describe('FF-38: terminal de projeto Python já nasce com o virtualenv (R52)', () => {
  it('toda sessão tmux passa pelo ambiente do projeto e o da chamada vence', () => {
    const adapter = read(TMUX_ADAPTER);
    expect(adapter).toContain('= resolvePythonTerminalEnv');
    expect(adapter).toMatch(/\{ \.\.\.\(await this\.projectEnvironment\(request\.workingDirectory\)\), (?:\.\.\.extra, )?\.\.\.request\.environment \}/);
  });

  it('o shell do Theia sem sessão tmux também recebe o ambiente', () => {
    expect(read(THEIA_BACKEND)).toMatch(/: \{ \.\.\.options, env: withPythonEnv\(/);
  });

  it('as duas detecções (main e Theia) procuram os mesmos venvs e marcadores', () => {
    const main = read(MAIN_DETECTION);
    const theia = read(THEIA_DETECTION);
    expect(listOf(theia, ['VENVS'])).toEqual(listOf(main, ['VENV_NAMES']));
    expect(listOf(theia, ['MARKERS'])).toEqual(listOf(main, ['PROJECT_MARKERS']));
    expect(listOf(theia, ['PACKAGE'])).toEqual(listOf(main, ['PACKAGE_MARKERS']));
    expect(listOf(main, ['VENV_NAMES'])).toContain('.venv');
  });

  it('a detecção nunca executa nada do projeto', () => {
    for (const source of [read(MAIN_DETECTION), read(THEIA_DETECTION)]) {
      expect(source).not.toMatch(/child_process|execFile|spawn|require\(|import\(/);
    }
  });
});
