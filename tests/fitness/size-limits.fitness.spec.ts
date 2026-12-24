import fs from 'node:fs';
import path from 'node:path';
import { ESLint } from 'eslint';
import { describe, it } from 'vitest';
import { REPO_ROOT, toRelativeRepoPath } from './fitness-helpers';
import { PRODUCTION_ROOTS, productionSources } from './fitness-sources';
import { expectWithinBaseline } from './ratchet';

const LIMIT_RULES = ['max-lines-per-function', 'max-params', 'max-depth'];
const GROWTH_WATCH_LINES = 220;

function usefulLines(content: string): number {
  return content.split('\n').filter((line) => !/^\s*$|^\s*\/\/|^\s*\/?\*/.test(line)).length;
}

/** "Function 'useX' has too many..." -> useX; sem nome (blocos) -> regra só. */
function subject(message: string): string {
  return /'([^']+)'/.exec(message)?.[1] ?? (message.startsWith('Constructor') ? 'constructor' : 'bloco');
}

describe('FF-16: tamanho de função, parâmetros e aninhamento', () => {
  it('função ≤ 60 linhas (componente .tsx ≤ 120), ≤ 4 parâmetros, ≤ 3 níveis de bloco', async () => {
    const eslint = new ESLint({
      cwd: REPO_ROOT,
      overrideConfig: [
        { files: ['**/*.ts'], rules: { 'max-lines-per-function': ['error', { max: 60, skipBlankLines: true, skipComments: true }] } },
        { files: ['**/*.tsx'], rules: { 'max-lines-per-function': ['error', { max: 120, skipBlankLines: true, skipComments: true }] } },
        { rules: { 'max-params': ['error', 4], 'max-depth': ['error', 3] } }
      ]
    });
    const results = await eslint.lintFiles(PRODUCTION_ROOTS.map((root) => `${root}/**/*.{ts,tsx}`));
    const violations = results
      .filter((result) => !/\.spec\.tsx?$/.test(result.filePath))
      .flatMap((result) =>
        result.messages
          .filter((message) => LIMIT_RULES.includes(message.ruleId ?? ''))
          .map((message) => `${toRelativeRepoPath(result.filePath)} ${message.ruleId} ${subject(message.message)}`)
      );
    expectWithinBaseline('size-limits', violations);
  }, 60_000);

  it('arquivo acima de 220 linhas úteis não cresce: a mudança que precisar crescer divide o arquivo', () => {
    const large = productionSources()
      .map((file) => ({ rel: file.rel, lines: usefulLines(file.content) }))
      .filter((file) => file.lines > GROWTH_WATCH_LINES);
    const baseline = new Map(
      (expectBaselineEntries() ?? []).map((entry) => {
        const [rel, lines] = entry.split(' ');
        return [rel ?? '', Number(lines)];
      })
    );
    const current = large.map((file) => {
      const allowed = baseline.get(file.rel);
      return `${file.rel} ${allowed !== undefined && file.lines <= allowed ? allowed : file.lines}`;
    });
    expectWithinBaseline('large-files', current);
  });
});

function expectBaselineEntries(): string[] | null {
  const file = path.join(__dirname, 'baselines', 'large-files.json');
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf-8')) as string[]) : null;
}
