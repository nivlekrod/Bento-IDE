import { describe, expect, it, vi } from 'vitest';
import { loadCodeFont } from './loadCodeFont.js';

describe('loadCodeFont', () => {
  it('espera a fonte do Bento, que mede as colunas do terminal, e não a reserva do sistema', async () => {
    let loaded = false;
    const load = vi.fn(async () => {
      await Promise.resolve();
      loaded = true;
      return [];
    });
    await loadCodeFont({ load });
    expect(load).toHaveBeenCalledWith("1em 'JetBrains Mono'");
    expect(loaded).toBe(true);
  });

  it('sem a fonte, o editor abre com a reserva', async () => {
    await expect(loadCodeFont({ load: () => Promise.reject(new Error('sem rede')) })).resolves.toBeUndefined();
  });
});
