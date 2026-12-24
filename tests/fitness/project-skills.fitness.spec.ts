import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildIdeGuidance, DEFAULT_TOOLS_SETTINGS } from '@bento/core-domain';
import { collectFiles, REPO_ROOT } from './fitness-helpers';
import { browserToolSections, IDE_SCHEMAS, ideVocabulary, readyCalls, schemaProblems, type SkillCall } from './skill-calls';

const SHELL_DIR = path.join(REPO_ROOT, 'packages/desktop-shell');
const CATALOG_DIR = path.join(SHELL_DIR, 'resources/skills');
const FEATURE_DIR = path.join(SHELL_DIR, 'src/main/features/project-skills');
const read = (file: string): string => fs.readFileSync(file, 'utf8');

interface CatalogEntry {
  readonly name: string;
  readonly version: number;
  readonly summary: string;
}

const catalog = (): CatalogEntry[] => (JSON.parse(read(path.join(CATALOG_DIR, 'catalog.json'))) as { skills: CatalogEntry[] }).skills;

const skillOf = (name: string): string => read(path.join(CATALOG_DIR, name, 'SKILL.md'));
const PROJECT_RULE_LINE =
  'Regra do projeto vence: se o CLAUDE.md, uma skill ou um hook do projeto define o fluxo (quando abrir aba, base, nome de branch, esperar ok, review), siga o projeto; esta skill só diz como chamar as ferramentas do Bento.';
const TOOL_WORD = /^[a-z]+(?:_[a-z]+)+$/;

/** Ferramentas e palavras de esquema citadas fora das chamadas prontas que nenhum MCP do Bento conhece. */
function unknownMentions(skill: string, browserTools: ReadonlyMap<string, string>, vocabulary: ReadonlySet<string>): string[] {
  const ide = [...skill.matchAll(/mcp__bento-ide__([a-z_]+)/g)].map((match) => match[1] ?? '').filter((name) => !IDE_SCHEMAS.has(name));
  const browser = [...skill.matchAll(/mcp__bento-browser__([a-z_]+)/g)].map((match) => match[1] ?? '').filter((name) => !browserTools.has(name));
  const quoted = [...skill.matchAll(/`([^`\n]+)`/g)]
    .map((match) => match[1] ?? '')
    .filter((word) => TOOL_WORD.test(word) && !IDE_SCHEMAS.has(word) && !browserTools.has(word) && !vocabulary.has(word));
  return [...ide, ...browser, ...quoted];
}

function callProblems(call: SkillCall, browserTools: ReadonlyMap<string, string>): string[] {
  const schema = IDE_SCHEMAS.get(call.tool);
  if (schema) {
    return schemaProblems(call.args, schema, call.tool);
  }
  const section = browserTools.get(call.tool);
  if (!section) {
    return [`${call.tool} não é ferramenta do bento-ide nem do bento-browser`];
  }
  return Object.keys(call.args).filter((key) => !section.includes(`\`${key}\``)).map((key) => `${call.tool}: ${key} não existe`);
}

describe('FF-73: skills do Bento instaláveis por projeto (R74)', () => {
  it('cada entrada do catálogo tem a pasta com SKILL.md do mesmo nome, curto e nas seções certas, e nenhuma pasta sobra', () => {
    const entries = catalog();
    expect(entries.map((entry) => entry.name)).toEqual(expect.arrayContaining(['bento-abas', 'bento-quadro', 'bento-navegador', 'bento-fluxos-e-gravacao', 'bento-editor', 'bento-ambiente']));
    const folders = fs.readdirSync(CATALOG_DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    expect(folders.sort()).toEqual(entries.map((entry) => entry.name).sort());
    for (const entry of entries) {
      expect(entry.name).toMatch(/^bento-[a-z0-9-]+$/);
      expect(entry.version).toBeGreaterThan(0);
      expect(entry.summary.length, entry.name).toBeGreaterThan(20);
      const skill = skillOf(entry.name);
      expect(skill, entry.name).toMatch(new RegExp(`^---\\nname: ${entry.name}\\ndescription: .+"[^"]+".+\\n---\\n`));
      expect(skill.split('\n').length, entry.name).toBeLessThanOrEqual(60);
      for (const heading of ['## Qual usar', '## Chamadas prontas', '## Limites', '## Não faça']) {
        expect(skill, `${entry.name}: ${heading}`).toContain(heading);
      }
    }
  });

  it('toda ferramenta citada existe e cada chamada pronta só usa parâmetros (e valores) que o esquema dela aceita', () => {
    const browserTools = browserToolSections();
    expect(browserTools.has('browser_find')).toBe(true);
    const vocabulary = ideVocabulary();
    for (const { name } of catalog()) {
      const skill = skillOf(name);
      const calls = readyCalls(skill);
      expect(calls.length, name).toBeGreaterThan(0);
      expect(calls.flatMap((call) => callProblems(call, browserTools)), name).toEqual([]);
      expect(unknownMentions(skill, browserTools, vocabulary), name).toEqual([]);
    }
  });

  it('toda skill começa dizendo que a regra do projeto vence a dela (R77), e nenhuma está na versão 1 de antes dessa regra', () => {
    for (const entry of catalog()) {
      const body = skillOf(entry.name).split('\n').slice(0, 12).join('\n');
      expect(body, entry.name).toContain(PROJECT_RULE_LINE);
      expect(entry.version, entry.name).toBeGreaterThanOrEqual(2);
    }
  });

  it('bento-abas cita as duas ferramentas e a pasta nova da aba', () => {
    const skill = skillOf('bento-abas');
    for (const word of ['open_tab', 'create_worktree', 'new_worktree']) {
      expect(skill).toContain(word);
    }
  });

  it('a checagem das chamadas pega parâmetro inventado, obrigatório faltando e valor fora do enum', () => {
    const schema = IDE_SCHEMAS.get('write_on_board');
    expect(schema).toBeDefined();
    const problems = schema ? schemaProblems({ texto: 'x', format: 'tabela' }, schema, 'write_on_board') : [];
    expect(problems).toEqual(expect.arrayContaining([expect.stringContaining('falta text'), expect.stringContaining('texto não existe'), expect.stringContaining('fora de')]));
    expect(readyCalls('## Chamadas prontas\n```json\nread_board {"filter": "x"}\n```\n')).toEqual([{ tool: 'read_board', args: { filter: 'x' } }]);
  });

  it('a orientação do Claude só resume e aponta skills que existem no catálogo, e toda skill nova é apontada', () => {
    const guidance = buildIdeGuidance({ ...DEFAULT_TOOLS_SETTINGS, browserEnabled: true });
    const pointed = new Set([...guidance.matchAll(/skills? (bento-[a-z-]+)(?: e (bento-[a-z-]+))?/g)].flatMap((match) => [match[1], match[2]]).filter(Boolean));
    expect([...pointed].sort()).toEqual(catalog().map((entry) => entry.name).sort());
    expect(guidance.length).toBeLessThan(2600);
  });

  it('o catálogo vai empacotado fora do app.asar (extraResources) e o main resolve o mesmo caminho', () => {
    expect(read(path.join(SHELL_DIR, 'electron-builder.yml'))).toMatch(/- from: resources\/skills\n\s+to: skills\n/);
    expect(read(path.join(SHELL_DIR, 'src/main/bootstrap/bentoPaths.ts'))).toContain(`path.join(process.resourcesPath, 'skills')`);
  });

  it('instalar escreve só em .claude/skills/<bento-...>, com nome conferido, e deixa fora do git', () => {
    const adapter = read(path.join(FEATURE_DIR, 'infrastructure/FsProjectSkillsAdapter.ts'));
    expect(adapter).toContain(`path.join(root, '.claude', 'skills', name)`);
    expect(adapter).toContain('isBentoSkillName(name)');
    expect(adapter).toContain('assertInsideProject');
    expect(adapter).toContain('addExcludeEntries');
    expect(read(path.join(REPO_ROOT, 'packages/core-domain/src/features/project-skills/domain/ProjectSkill.ts'))).toContain('BENTO_SKILL_NAME = /^bento-');
  });

  it('a tela manda só o id da aba e o nome da skill: nada de caminho no IPC', () => {
    const ipc = read(path.join(FEATURE_DIR, 'ipc/ProjectSkillsIpcController.ts'));
    expect(ipc).toContain('.regex(BENTO_SKILL_NAME)');
    expect(ipc).not.toMatch(/\b(directory|path|folder)\s*:/);
    expect(ipc).not.toMatch(/from '\.\.\/infrastructure/);
  });

  it('sem --plugin-dir: a skill não pode aparecer duas vezes', () => {
    expect(fs.existsSync(path.join(SHELL_DIR, 'resources/claude-plugin'))).toBe(false);
    const sources = ['packages/desktop-shell/src', 'packages/core-domain/src'].flatMap((dir) => collectFiles(path.join(REPO_ROOT, dir), ['.ts', '.tsx']));
    expect(sources.filter((file) => read(file).includes('--plugin-dir'))).toEqual([]);
  });
});
