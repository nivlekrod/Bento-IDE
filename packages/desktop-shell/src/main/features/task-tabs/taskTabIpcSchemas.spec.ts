import { describe, expect, it } from 'vitest';
import { openSchema } from './taskTabIpcSchemas';

const BASE = { workspaceId: 'w', projectId: 'p', projectName: 'proj', projectRootPath: '/proj' };

describe('pedido de abrir aba numa worktree que já existe', () => {
  it('aceita pasta absoluta dos dois sistemas e recusa relativa', () => {
    const accepts = (existingWorktreeDirectory: string): boolean => openSchema.safeParse({ ...BASE, existingWorktreeDirectory }).success;
    expect(['/proj/worktrees/a', 'C:\\proj\\worktrees\\a', 'D:/proj/a', '\\\\servidor\\times\\a'].map(accepts)).toEqual([true, true, true, true]);
    expect(['worktrees/a', '..\\a', 'C:a', ''].map(accepts)).toEqual([false, false, false, false]);
  });
});
