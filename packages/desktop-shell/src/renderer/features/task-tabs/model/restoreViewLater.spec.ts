import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreViewLater } from './restoreViewLater';

describe('restoreViewLater (menu fechado: a view do Theia volta)', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('volta para a aba ativa na hora de voltar, não para a de quando o menu fechou', () => {
    let activeTabId = 'aba-1';
    const restore = vi.fn();
    restoreViewLater(() => ({ activeTabId, modalOpen: false }), restore);
    // O "+" fechou o menu e a aba nova abriu antes de a view voltar.
    activeTabId = 'aba-2';
    vi.runAllTimers();
    expect(restore.mock.calls).toEqual([['aba-2']]);
  });

  it('não volta por cima de um modal que abriu no meio do caminho', () => {
    let modalOpen = false;
    const restore = vi.fn();
    restoreViewLater(() => ({ activeTabId: 'aba-1', modalOpen }), restore);
    modalOpen = true;
    vi.runAllTimers();
    expect(restore).not.toHaveBeenCalled();
  });

  it('outro menu aberto em seguida cancela a volta', () => {
    const restore = vi.fn();
    const cancel = restoreViewLater(() => ({ activeTabId: 'aba-1', modalOpen: false }), restore);
    cancel();
    vi.runAllTimers();
    expect(restore).not.toHaveBeenCalled();
  });
});
