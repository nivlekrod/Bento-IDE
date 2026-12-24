import { describe, expect, it } from 'vitest';
import { findRescueSources, looksLikeFile } from './terminalFileRescue.js';
import type { TerminalFileSystem } from './terminalFileResolution.js';

const REPO = '/home/dev/proj';
const TAB = '/home/dev/wt/aba-2';
const OTHER = '/home/dev/proj-wt/tarefa';

function memoryFs(files: Record<string, string | number>): TerminalFileSystem {
  return {
    isFile: async (path) => path in files,
    readText: async (path) => (typeof files[path] === 'string' ? (files[path] as string) : undefined),
    listDirectory: async (dir) => [...new Set(Object.keys(files).filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1).split('/')[0] ?? ''))],
    modifiedAt: async (path) => (typeof files[path] === 'number' ? (files[path] as number) : 0),
    findFiles: async (term, roots) => Object.keys(files).filter((p) => roots.some((root) => p.startsWith(`${root}/`)) && p.includes(term))
  };
}

const disk = {
  [`${TAB}/.git`]: `gitdir: ${REPO}/.git/worktrees/aba-2\n`,
  [`${REPO}/.git/worktrees/aba-2/gitdir`]: `${TAB}/.git\n`,
  [`${REPO}/.git/worktrees/tarefa/gitdir`]: `${OTHER}/.git\n`,
  [`${OTHER}/backend/docs/plan.md`]: 5,
  [`${REPO}/backend/docs/plan.md`]: 9,
  [`${TAB}/frontend/ja-existe.md`]: 1,
  [`${REPO}/frontend/ja-existe.md`]: 1
};
const input = (path: string) => ({ path, cwd: TAB, workspaceRoots: [TAB], home: '/home/dev' });

describe('findRescueSources', () => {
  it('mantém o caminho relativo à worktree de origem, mais recente primeiro', async () => {
    const found = await findRescueSources(input('/aba-2/plan.md'), memoryFs(disk));
    expect(found).toEqual([
      { source: `${REPO}/backend/docs/plan.md`, destination: `${TAB}/backend/docs/plan.md` },
      { source: `${OTHER}/backend/docs/plan.md`, destination: `${TAB}/backend/docs/plan.md` }
    ]);
  });

  it('não sobrescreve arquivo que já existe na aba', async () => {
    expect(await findRescueSources(input('ja-existe.md'), memoryFs(disk))).toEqual([]);
  });

  it('vazio quando nenhum arquivo com esse nome existe', async () => {
    expect(await findRescueSources(input('nada.md'), memoryFs(disk))).toEqual([]);
  });
});

describe('looksLikeFile', () => {
  it('só caminho com extensão', () => {
    expect(looksLikeFile('/x/plan-for-review.md')).toBe(true);
    expect(looksLikeFile('POC/flake/worktrees')).toBe(false);
  });
});

describe('findRescueSources no Windows', () => {
  it('nome escrito com \\ e ponteiros do git com C:/', async () => {
    const files = {
      '/c:/wt/aba/.git': 'gitdir: C:/proj/.git/worktrees/aba\n',
      '/c:/proj/.git/worktrees/aba/gitdir': 'C:/wt/aba/.git\n',
      '/c:/proj/docs/plan.md': 1
    };
    const found = await findRescueSources({ path: 'docs\\plan.md', cwd: '/c:/wt/aba', workspaceRoots: ['/c:/wt/aba'], home: '/c:/Users/dev' }, memoryFs(files));
    expect(found).toEqual([{ source: '/c:/proj/docs/plan.md', destination: '/c:/wt/aba/docs/plan.md' }]);
    expect(looksLikeFile('docs.d\\plano')).toBe(false);
  });
});
