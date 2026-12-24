import { describe, expect, it } from 'vitest';
import { AUTO_OPEN_LIMIT, type ChangedFile, filesToAutoOpen, groupChangedFiles, isChangedFileList } from './changedFiles.js';

const file = (path: string, extra: Partial<ChangedFile> = {}): ChangedFile => ({
  path,
  label: path.split('/').pop() ?? path,
  group: '',
  status: 'modified',
  ...extra
});

describe('filesToAutoOpen', () => {
  it('a primeira lista só vira referência: nada abre', () => {
    expect(filesToAutoOpen(null, [file('/p/a.ts')])).toEqual([]);
  });

  it('abre só o que entrou desde a lista anterior', () => {
    expect(filesToAutoOpen(new Set(['/p/a.ts']), [file('/p/a.ts'), file('/p/b.ts')])).toEqual(['/p/b.ts']);
  });

  it('apagado e binário não abrem; no máximo o limite de uma vez', () => {
    const many = Array.from({ length: AUTO_OPEN_LIMIT + 3 }, (_, index) => file(`/p/f${index}.ts`));
    const opened = filesToAutoOpen(new Set(), [file('/p/x.ts', { status: 'deleted' }), file('/p/logo.png'), ...many]);
    expect(opened).toEqual(many.slice(0, AUTO_OPEN_LIMIT).map((item) => item.path));
  });

  it('arquivo que saiu da lista e voltou abre de novo', () => {
    expect(filesToAutoOpen(new Set(['/p/b.ts']), [file('/p/a.ts')])).toEqual(['/p/a.ts']);
  });
});

describe('groupChangedFiles', () => {
  it('pasta da aba primeiro, depois as worktrees de fora', () => {
    const groups = groupChangedFiles([file('/wt/x.ts', { group: 'tarefa' }), file('/p/a.ts')]);
    expect(groups.map((group) => [group.name, group.files.map((item) => item.path)])).toEqual([
      ['', ['/p/a.ts']],
      ['tarefa', ['/wt/x.ts']]
    ]);
  });

  it('sem arquivo na aba, o grupo dela não aparece', () => {
    expect(groupChangedFiles([file('/wt/x.ts', { group: 'tarefa' })]).map((group) => group.name)).toEqual(['tarefa']);
  });
});

describe('isChangedFileList', () => {
  it('aceita a lista do main e recusa formato estranho', () => {
    expect(isChangedFileList([file('/p/a.ts')])).toBe(true);
    expect(isChangedFileList([file('/wt/a.ts', { group: 'worktrees/FL-1 · fix/x', status: 'committed' })])).toBe(true);
    expect(isChangedFileList([file('C:\\p\\a.ts')])).toBe(true);
    expect(isChangedFileList([{ ...file('/p/a.ts'), path: 'relativo.ts' }])).toBe(false);
    expect(isChangedFileList([{ ...file('/p/a.ts'), status: 'x' }])).toBe(false);
    expect(isChangedFileList(null)).toBe(false);
  });
});
