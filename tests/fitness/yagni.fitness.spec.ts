import path from 'node:path';
import { describe, it } from 'vitest';
import { extractImportSpecifiers } from './fitness-helpers';
import { productionSources, resolveRelative, type SourceFile } from './fitness-sources';
import { expectWithinBaseline } from './ratchet';

/** Pontos de entrada: carregados pelo Electron, pelo Vite, pelo Theia ou pelo pacote. */
const ENTRY_POINTS = [
  /core-domain\/src\/index\.ts$/,
  /main\/bootstrap\/(index|sessionService)\.ts$/,
  /preload\/(index|ideView)\.ts$/,
  /renderer\/main\.tsx$/,
  /bento-theia-extension\/src\/(browser|node)\/[\w-]+-(frontend|backend)-module\.ts$/,
  // Tipos de pacote que não traz os seus (`declare module`): o tsconfig carrega, ninguém importa.
  /desktop-shell\/src\/types\/[\w-]+\.d\.ts$/
];

function importedFiles(sources: SourceFile[]): Set<string> {
  const imported = new Set<string>();
  for (const file of sources) {
    for (const spec of extractImportSpecifiers(file.content).filter((item) => item.startsWith('.'))) {
      const target = resolveRelative(file.abs, spec);
      if (target) {
        imported.add(target);
      }
    }
  }
  return imported;
}

describe('FF-19: YAGNI — nada sobrando', () => {
  it('nenhum arquivo de produção órfão (que ninguém importa)', () => {
    const sources = productionSources();
    const imported = importedFiles(sources);
    const orphans = sources
      .filter((file) => !imported.has(file.abs) && !ENTRY_POINTS.some((entry) => entry.test(file.rel)))
      .map((file) => file.rel);
    expectWithinBaseline('orphan-files', orphans);
  });

  it('nenhum export de index.ts de feature que ninguém fora da feature usa', () => {
    const sources = productionSources();
    const dead: string[] = [];
    for (const index of sources.filter((file) => /desktop-shell\/src\/(main|renderer)\/features\/[^/]+\/index\.ts$/.test(file.rel))) {
      const featureDir = path.posix.dirname(index.rel);
      const names = [...index.content.matchAll(/(?:^|[{,]\s*)(?:type\s+)?(\w+)(?=\s*(?:,|\}|$))/gm)].map((match) => match[1] ?? '');
      const outside = sources.filter((file) => !file.rel.startsWith(`${featureDir}/`));
      for (const name of new Set(names.filter((item) => item.length > 1 && item !== 'type'))) {
        const used = outside.some((file) => new RegExp(`\\b${name}\\b`).test(file.content));
        if (!used) {
          dead.push(`${index.rel} ${name}`);
        }
      }
    }
    expectWithinBaseline('dead-exports', dead);
  });

  it('sem código comentado e sem TODO/FIXME sem dono', () => {
    const commentedCode = /^\s*\/\/\s*(const|let|var|import|return|await|if \(|for \(|function|export|this\.)\b/;
    const violations = productionSources().flatMap((file) =>
      file.content
        .split('\n')
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => commentedCode.test(line) || /\b(TODO|FIXME|XXX)\b(?!\()/.test(line))
        .map(({ index }) => `${file.rel}:${index + 1}`)
    );
    expectWithinBaseline('commented-code', violations);
  });
});
