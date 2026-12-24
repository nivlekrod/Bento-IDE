import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectFiles, extractImportSpecifiers, REPO_ROOT, toRelativeRepoPath } from './fitness-helpers';

const PRODUCTION_FILES = [
  'packages/core-domain/src',
  'packages/desktop-shell/src',
  'packages/ide-workbench/bento-theia-extension/src'
].flatMap((dir) => collectFiles(path.join(REPO_ROOT, dir), ['.ts', '.tsx']));
const MAIN_DIR = path.join(REPO_ROOT, 'packages/desktop-shell/src/main');

function read(file: string): string {
  return fs.readFileSync(file, 'utf-8');
}

describe('FF-11: código de produção limpo', () => {
  it('sem console de debug, debugger, @ts-ignore/@ts-nocheck', () => {
    const forbidden = /console\.(log|debug|info)\(|\bdebugger;|@ts-ignore|@ts-nocheck/;
    const violations = PRODUCTION_FILES.filter((file) => forbidden.test(read(file))).map(toRelativeRepoPath);
    expect(violations).toEqual([]);
  });

  it('eslint-disable só para react-hooks/exhaustive-deps, e só na linha', () => {
    const violations: string[] = [];
    for (const file of PRODUCTION_FILES) {
      read(file).split('\n').forEach((line, index) => {
        if (line.includes('eslint-disable') && !/eslint-disable-next-line react-hooks\/exhaustive-deps\s*$/.test(line)) {
          violations.push(`${toRelativeRepoPath(file)}:${index + 1}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });
});

describe('FF-12: helpers comuns do main existem uma vez só (main/shared)', () => {
  it('helpers de IPC, ENOENT e gravação atômica não são redeclarados nas features', () => {
    const shared = /function (isFileNotFound|respond|fromDomainResult|toUnexpectedError|writeJsonAtomically)\b|private async writeAtomically\([^)]*\): Promise<void> \{\n\s+const/;
    const violations = collectFiles(MAIN_DIR, ['.ts'])
      .filter((file) => !toRelativeRepoPath(file).includes('/main/shared/') && shared.test(read(file)))
      .map(toRelativeRepoPath);
    expect(violations).toEqual([]);
  });
});

/** Exceção antiga, a migrar para use case; a lista só pode diminuir. */
const IPC_REPOSITORY_LEGACY = ['ClaudeAccountIpcController.ts'];

describe('FF-13: IPC fala com use cases, não com o repositório', () => {
  it('controller de IPC não importa JsonFile*Repository (exceto a lista legada, que precisa continuar valendo)', () => {
    const files = collectFiles(MAIN_DIR, ['.ts']).filter((file) => toRelativeRepoPath(file).includes('/ipc/'));
    const offenders = files
      .filter((file) => extractImportSpecifiers(read(file)).some((spec) => /JsonFile\w*Repository/.test(spec)))
      .map((file) => path.basename(file));
    expect(offenders.filter((name) => !IPC_REPOSITORY_LEGACY.includes(name))).toEqual([]);
    expect(IPC_REPOSITORY_LEGACY.filter((name) => !offenders.includes(name))).toEqual([]);
  });
});

describe('FF-14: preloads com sandbox não compartilham módulos', () => {
  it('preload da janela e preload da view do Theia não importam o mesmo arquivo', () => {
    const preloadDir = path.join(REPO_ROOT, 'packages/desktop-shell/src/preload');
    const imports = (name: string) =>
      new Set(extractImportSpecifiers(read(path.join(preloadDir, name))).filter((spec) => spec.startsWith('.')));
    const windowImports = imports('index.ts');
    const shared = [...imports('ideView.ts')].filter((spec) => windowImports.has(spec));
    expect(shared).toEqual([]);
  });
});

describe('FF-35: arquivo aberto pelo usuário passa pelo OpenerService', () => {
  const EXTENSION_DIR = path.join(REPO_ROOT, 'packages/ide-workbench/bento-theia-extension/src/browser');
  /** Só onde o alvo é texto de propósito: edição proposta, "editar" do Markdown, "ver código" do SVG, e o open_file já desviado para os visualizadores. */
  const TEXT_ON_PURPOSE = [
    'BentoIdeBridgeContribution.ts',
    'BentoIdeEditProposal.ts',
    'markdown/BentoMarkdownContribution.ts',
    'image/bindBentoImage.ts',
    // Não abre nada: só observa os editores já abertos para pintar verde e vermelho.
    'BentoChangedLinesContribution.ts'
  ];

  it('EditorManager só abre arquivo onde o texto é intencional (imagem, PDF e Markdown têm visualizador)', () => {
    const violations = collectFiles(EXTENSION_DIR, ['.ts'])
      .filter((file) => read(file).includes('EditorManager'))
      .map((file) => path.relative(EXTENSION_DIR, file).replaceAll('\\', '/'))
      .filter((file) => !TEXT_ON_PURPOSE.includes(file));
    expect(violations).toEqual([]);
  });
});
