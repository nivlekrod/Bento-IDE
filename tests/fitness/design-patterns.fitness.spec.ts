import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { collectFiles, extractImportSpecifiers, REPO_ROOT } from './fitness-helpers';
import { productionSources, resolveRelative, type SourceFile } from './fitness-sources';
import { expectWithinBaseline } from './ratchet';

const sources = productionSources();
const byAbs = new Map(sources.map((file) => [file.abs, file]));

function relativeTargets(file: SourceFile): SourceFile[] {
  return extractImportSpecifiers(file.content)
    .filter((spec) => spec.startsWith('.'))
    .map((spec) => byAbs.get(resolveRelative(file.abs, spec) ?? ''))
    .filter((target): target is SourceFile => target !== undefined);
}

describe('FF-20: dependências prontas (DIP) — infraestrutura só é criada no bootstrap', () => {
  it('classe de main/features/*/infrastructure só tem `new` no bootstrap ou na própria infraestrutura', () => {
    const infraClasses = sources
      .filter((file) => /\/main\/features\/[^/]+\/infrastructure\//.test(file.rel))
      .flatMap((file) => [...file.content.matchAll(/export class (\w+)/g)].map((match) => match[1] ?? ''));
    const violations = sources
      .filter((file) => !/\/main\/bootstrap\/|\/infrastructure\//.test(file.rel))
      .flatMap((file) => infraClasses.filter((name) => new RegExp(`new ${name}\\(`).test(file.content)).map((name) => `${file.rel} new ${name}`));
    expectWithinBaseline('dip-construction', violations);
  });
});

describe('FF-21: direção das camadas e sem ciclos', () => {
  it('application não importa infrastructure/ipc; infrastructure não importa ipc; domain não importa application', () => {
    const rules: Array<[RegExp, RegExp]> = [
      [/\/application\//, /\/(infrastructure|ipc)\//],
      [/\/infrastructure\//, /\/ipc\//],
      [/\/domain\//, /\/(application|infrastructure|ipc)\//]
    ];
    const violations = sources.flatMap((file) =>
      relativeTargets(file)
        .filter((target) => rules.some(([from, to]) => from.test(file.rel) && to.test(target.rel)))
        .map((target) => `${file.rel} -> ${target.rel}`)
    );
    expectWithinBaseline('layer-direction', violations);
  });

  it('nenhum import circular entre arquivos', () => {
    const targets = new Map(sources.map((file) => [file.rel, relativeTargets(file).map((target) => target.rel)]));
    const comesBack = (start: string): boolean => {
      const seen = new Set(targets.get(start));
      for (const rel of seen) {
        targets.get(rel)?.forEach((next) => seen.add(next));
      }
      return seen.has(start);
    };
    // Só quem volta a si mesmo está num ciclo; seguir todos os caminhos do projeto levava quase 1 min.
    const inCycle = new Set([...targets.keys()].filter(comesBack));
    const cycles = new Set<string>();
    const visit = (rel: string, stack: string[]) => {
      for (const target of (targets.get(rel) ?? []).filter((item) => inCycle.has(item))) {
        const at = stack.indexOf(target);
        if (at >= 0) {
          cycles.add(stack.slice(at).concat(target).join(' -> '));
        } else if (stack.length < 25) {
          visit(target, [...stack, target]);
        }
      }
    };
    inCycle.forEach((rel) => visit(rel, [rel]));
    const normalized = [...cycles].map((cycle) => [...new Set(cycle.split(' -> '))].sort().join(' | '));
    expectWithinBaseline('import-cycles', normalized);
  }, 60_000);
});

describe('FF-22: nomes seguem o padrão', () => {
  it('IpcController, UseCase/Dto, hooks em hooks/ e componentes em PascalCase', () => {
    const rules: Array<(file: SourceFile, name: string) => string | null> = [
      (file, name) =>
        /\/main\/features\/[^/]+\/ipc\//.test(file.rel) && !name.endsWith('IpcController.ts') ? 'arquivo de ipc/ termina com IpcController.ts' : null,
      (file, name) =>
        /core-domain\/src\/features\/[^/]+\/application\//.test(file.rel) && !/(UseCases?|Dto)\.ts$/.test(name) ? 'application/ tem *UseCase.ts ou *Dto.ts' : null,
      (file) =>
        /export function use[A-Z]/.test(file.content) && !/\/(hooks|shared\/ui)\//.test(file.rel) ? 'hook fora de hooks/' : null,
      (file, name) =>
        file.rel.includes('/renderer/') && name.endsWith('.tsx') && !/^[A-Z]/.test(name) && name !== 'main.tsx' ? 'componente em PascalCase' : null
    ];
    const violations = sources.flatMap((file) =>
      rules
        .map((rule) => rule(file, path.basename(file.rel)))
        .filter((message): message is string => message !== null)
        .map((message) => `${file.rel}: ${message}`)
    );
    expectWithinBaseline('naming', violations);
  });
});

describe('FF-23: regra e adaptador têm teste', () => {
  it('todo *UseCase, JsonFile*Repository e *Adapter aparece num .spec', () => {
    const specs = ['packages'].flatMap((root) =>
      collectFiles(path.join(REPO_ROOT, root), ['.spec.ts', '.spec.tsx'], false).map((file) => fs.readFileSync(file, 'utf-8'))
    );
    const untested = sources
      .filter((file) => /(UseCases?|Repository|Adapter)\.ts$/.test(file.rel) && /(class|function) \w/.test(file.content))
      .filter((file) => !/domain\/\w+Ports?\.ts$/.test(file.rel))
      .flatMap((file) => [...file.content.matchAll(/export class (\w+)/g)].map((match) => ({ file, name: match[1] ?? '' })))
      .filter(({ name }) => !specs.some((spec) => new RegExp(`\\b${name}\\b`).test(spec)))
      .map(({ file, name }) => `${file.rel} ${name}`);
    expectWithinBaseline('untested', untested);
  });
});
