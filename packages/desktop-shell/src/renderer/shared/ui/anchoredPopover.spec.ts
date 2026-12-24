import { describe, expect, it } from 'vitest';
import { popoverBox } from './anchoredPopover';

describe('menu de lembretes preso à janela', () => {
  const viewport = { width: 1100, height: 720 };

  it('alinha pela direita ao botão quando cabe', () => {
    expect(popoverBox({ right: 900, bottom: 100 }, viewport, 440)).toEqual({ left: 460, top: 104, width: 440, maxHeight: 608 });
  });

  it('botão perto da borda esquerda: o menu não sai da janela', () => {
    const box = popoverBox({ right: 180, bottom: 190 }, viewport, 440);
    expect(box.left).toBe(8);
    expect(box.left + box.width).toBeLessThanOrEqual(viewport.width - 8);
  });

  it('janela estreita: o menu encolhe e continua dentro, com rolagem até o fim da janela', () => {
    const box = popoverBox({ right: 300, bottom: 600 }, { width: 320, height: 700 }, 440);
    expect(box.width).toBe(304);
    expect(box.left).toBe(8);
    expect(box.top + box.maxHeight).toBeLessThanOrEqual(700 - 8 + 0.001);
  });
});
