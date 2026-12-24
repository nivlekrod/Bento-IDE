import { describe, expect, it } from 'vitest';
import { endsWithTerm, gitWorktreeRoots, joinPath, parseTerminalLink, resolveTerminalFile, type TerminalFileSystem } from './terminalFileResolution.js';

const REPO = '/home/dev/boss/boss2.0';
const BENTO_WT = '/home/dev/.local/share/bento/worktrees/boss2-0/aba-2-0e4188';
const CLAUDE_WT = '/home/dev/boss/boss2.0-wt/mcp-45236-dev';

/** Disco em memória com o mesmo desenho do boss2.0: raiz, worktree do Bento e worktree criada pelo Claude. */
function memoryFs(files: Record<string, string | number>): TerminalFileSystem & { searchedRoots: string[][] } {
  const searchedRoots: string[][] = [];
  const isFile = (path: string): boolean => path in files;
  return {
    searchedRoots,
    isFile: async (path) => isFile(path),
    readText: async (path) => (typeof files[path] === 'string' ? (files[path] as string) : undefined),
    listDirectory: async (dir) => [...new Set(Object.keys(files).filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1).split('/')[0] ?? ''))],
    modifiedAt: async (path) => (typeof files[path] === 'number' ? (files[path] as number) : 0),
    findFiles: async (term, roots) => {
      searchedRoots.push([...roots]);
      return Object.keys(files).filter((p) => roots.some((root) => p.startsWith(`${root}/`)) && p.toLowerCase().includes(term.toLowerCase()));
    }
  };
}

const disk = {
  [`${REPO}/.git/HEAD`]: 'ref: refs/heads/develop',
  [`${REPO}/.git/worktrees/aba-2-0e4188/gitdir`]: `${BENTO_WT}/.git\n`,
  [`${REPO}/.git/worktrees/mcp-45236-dev/gitdir`]: `${CLAUDE_WT}/.git\n`,
  [`${BENTO_WT}/.git`]: `gitdir: ${REPO}/.git/worktrees/aba-2-0e4188\n`,
  [`${REPO}/frontend/src/components/contract/FaturamentoFormModal.vue`]: 1,
  [`${REPO}/backend/app/mcp/tools/faturamentos_buscar.ts`]: 5,
  [`${REPO}/backend/app/xfaturamentos_buscar.ts`]: 9,
  [`${BENTO_WT}/frontend/src/App.vue`]: 1,
  [`${CLAUDE_WT}/frontend/src/components/contract/FaturamentoFormModal.datas.spec.ts`]: 7
};

const input = (path: string, cwd = REPO) => ({ path, cwd, workspaceRoots: [cwd], home: '/home/dev' });

describe('parseTerminalLink: caminho, linha e coluna', () => {
  it('separa :linha:coluna, :linha e (linha,coluna)', () => {
    expect(parseTerminalLink('src/a.ts:123:7')).toEqual({ path: 'src/a.ts', line: 123, column: 7 });
    expect(parseTerminalLink('src/a.ts:123')).toEqual({ path: 'src/a.ts', line: 123 });
    expect(parseTerminalLink('src/a.ts(12, 4)')).toEqual({ path: 'src/a.ts', line: 12, column: 4 });
    expect(parseTerminalLink('/abs/b.ts:')).toEqual({ path: '/abs/b.ts' });
    expect(parseTerminalLink('FaturamentoFormModal.datas.spec.ts')).toEqual({ path: 'FaturamentoFormModal.datas.spec.ts' });
  });
});

describe('resolveTerminalFile', () => {
  it('relativo à pasta da aba abre direto, sem busca', async () => {
    const fs = memoryFs(disk);
    expect(await resolveTerminalFile(input('frontend/src/components/contract/FaturamentoFormModal.vue'), fs)).toEqual([
      `${REPO}/frontend/src/components/contract/FaturamentoFormModal.vue`
    ]);
    expect(fs.searchedRoots).toEqual([]);
  });

  it('dentro da worktree da aba resolve contra a worktree, não contra a raiz', async () => {
    expect(await resolveTerminalFile(input('./frontend/src/App.vue', BENTO_WT), memoryFs(disk))).toEqual([`${BENTO_WT}/frontend/src/App.vue`]);
  });

  it('absoluto e ~/ abrem mesmo fora do workspace; absoluto inexistente não vira busca', async () => {
    const fs = memoryFs(disk);
    const outside = `${CLAUDE_WT}/frontend/src/components/contract/FaturamentoFormModal.datas.spec.ts`;
    expect(await resolveTerminalFile(input(outside), fs)).toEqual([outside]);
    expect(await resolveTerminalFile({ ...input('~/boss/boss2.0/backend/app/mcp/tools/faturamentos_buscar.ts') }, fs)).toEqual([
      `${REPO}/backend/app/mcp/tools/faturamentos_buscar.ts`
    ]);
    expect(await resolveTerminalFile(input('/nao/existe.ts'), fs)).toEqual([]);
    expect(fs.searchedRoots).toEqual([]);
  });

  it('relativo a uma subpasta (ex.: backend/) acha pelo fim exato do caminho, não por "contém"', async () => {
    expect(await resolveTerminalFile(input('app/mcp/tools/faturamentos_buscar.ts'), memoryFs(disk))).toEqual([
      `${REPO}/backend/app/mcp/tools/faturamentos_buscar.ts`
    ]);
    expect(await resolveTerminalFile(input('faturamentos_buscar.ts'), memoryFs(disk))).toEqual([`${REPO}/backend/app/mcp/tools/faturamentos_buscar.ts`]);
  });

  it('o caso dela: arquivo só existe na worktree que o Claude criou fora do projeto', async () => {
    const fs = memoryFs(disk);
    expect(await resolveTerminalFile(input('FaturamentoFormModal.datas.spec.ts'), fs)).toEqual([
      `${CLAUDE_WT}/frontend/src/components/contract/FaturamentoFormModal.datas.spec.ts`
    ]);
    expect(fs.searchedRoots).toEqual([[REPO], [BENTO_WT, CLAUDE_WT]]);
  });

  it('vários candidatos vêm do mais recente para o mais antigo', async () => {
    const fs = memoryFs({ ...disk, [`${CLAUDE_WT}/backend/app/mcp/tools/faturamentos_buscar.ts`]: 50 });
    expect(await resolveTerminalFile(input('app/mcp/tools/faturamentos_buscar.ts', BENTO_WT), fs)).toEqual([
      `${CLAUDE_WT}/backend/app/mcp/tools/faturamentos_buscar.ts`,
      `${REPO}/backend/app/mcp/tools/faturamentos_buscar.ts`
    ]);
  });

  it('inexistente em todo lugar: vazio (a IDE mostra o erro)', async () => {
    expect(await resolveTerminalFile(input('nao/existe.ts'), memoryFs(disk))).toEqual([]);
  });
});

describe('ajudantes', () => {
  it('worktrees git vistas da raiz e de dentro de uma worktree', async () => {
    const expected = [REPO, BENTO_WT, CLAUDE_WT];
    expect(await gitWorktreeRoots(REPO, memoryFs(disk))).toEqual(expected);
    expect(await gitWorktreeRoots(BENTO_WT, memoryFs(disk))).toEqual(expected);
  });

  it('joinPath normaliza e endsWithTerm exige o fim exato', () => {
    expect(joinPath('/a/b/', './c/../d.ts')).toBe('/a/b/d.ts');
    expect(endsWithTerm('/r/backend/app/x.ts', 'app/x.ts')).toBe(true);
    expect(endsWithTerm('/r/backend/xapp/x.ts', 'app/x.ts')).toBe(false);
  });
});

describe('resolveTerminalFile no Windows', () => {
  const ROOT = '/c:/dev/boss';
  const WT = '/c:/dev/boss-wt/tarefa';
  const files = {
    [`${ROOT}/.git/worktrees/tarefa/gitdir`]: 'C:/dev/boss-wt/tarefa/.git\n',
    [`${WT}/.git`]: 'gitdir: C:/dev/boss/.git/worktrees/tarefa\n',
    [`${ROOT}/src/App.vue`]: 1,
    [`${WT}/api/rota nova.ts`]: 2
  };
  const open = (path: string, cwd = ROOT) => resolveTerminalFile({ path, cwd, workspaceRoots: [cwd], home: '/c:/Users/dev' }, memoryFs(files));

  it('caminho inteiro com \\, com / e no formato do Git Bash', async () => {
    for (const path of ['C:\\dev\\boss\\src\\App.vue', 'c:/dev/boss/src/App.vue', '/c/dev/boss/src/App.vue']) {
      expect(await open(path), path).toEqual([`${ROOT}/src/App.vue`]);
    }
  });

  it('relativo com \\, na pasta da aba e nas outras worktrees (ponteiros do git com C:/)', async () => {
    expect(await open('src\\App.vue')).toEqual([`${ROOT}/src/App.vue`]);
    expect(await open('.\\api\\rota nova.ts')).toEqual([`${WT}/api/rota nova.ts`]);
    expect(await open('src\\App.vue', WT)).toEqual([`${ROOT}/src/App.vue`]);
  });
});
