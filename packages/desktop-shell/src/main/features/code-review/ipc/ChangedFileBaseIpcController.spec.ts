import { describe, expect, it, vi } from 'vitest';
import { baseContentFor } from './ChangedFileBaseIpcController';

const FILE = { path: '/w/a.ts', label: 'a.ts', group: '', status: 'modified' as const };

describe('baseContentFor', () => {
  it('lê só arquivo da lista da aba do remetente', async () => {
    const readBase = vi.fn().mockResolvedValue('antes');
    const deps = {
      tabIdForWebContents: (id: number) => (id === 1 ? 't1' : null),
      sentFile: (tabId: string, path: string) => (tabId === 't1' && path === FILE.path ? FILE : null),
      readBase
    };
    expect(await baseContentFor(deps, 1, '/w/a.ts')).toEqual({ ok: true, data: 'antes' });
    expect(await baseContentFor(deps, 1, '/etc/passwd')).toEqual({ ok: true, data: null });
    expect(await baseContentFor(deps, 2, '/w/a.ts')).toEqual({ ok: true, data: null });
    expect(await baseContentFor(deps, 1, 42)).toEqual({ ok: true, data: null });
    expect(readBase).toHaveBeenCalledTimes(1);
  });

  it('aceita o caminho do Windows; relativo não chega na lista', async () => {
    const sentFile = vi.fn().mockReturnValue(null);
    const deps = { tabIdForWebContents: () => 't1', sentFile, readBase: vi.fn() };
    await baseContentFor(deps, 1, 'C:\\w\\a.ts');
    await baseContentFor(deps, 1, 'w/a.ts');
    expect(sentFile.mock.calls).toEqual([['t1', 'C:\\w\\a.ts'], ['t1', '']]);
  });
});
