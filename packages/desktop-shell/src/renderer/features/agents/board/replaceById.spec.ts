import { describe, expect, it } from 'vitest';
import { requestBoardFocus, takeBoardFocus } from './boardFocus';
import { replaceById } from './replaceById';

describe('cartões de lembrete chegando ao quadro aberto (R79)', () => {
  it('mesmo id substitui no lugar; novo vai para o fim; o resto não muda', () => {
    const existing = [{ id: 'a', v: 1 }, { id: 'meu', v: 1 }, { id: 'b', v: 1 }];
    expect(replaceById(existing, [{ id: 'b', v: 2 }, { id: 'c', v: 1 }])).toEqual([{ id: 'a', v: 1 }, { id: 'meu', v: 1 }, { id: 'b', v: 2 }, { id: 'c', v: 1 }]);
  });

  it('"Ver no Quadro" guarda o pedido por workspace até o quadro abrir, uma vez só', () => {
    const heard: string[] = [];
    const listener = (event: Event) => heard.push((event as CustomEvent<string>).detail);
    const target = new EventTarget();
    Object.assign(globalThis, { window: Object.assign(target, { dispatchEvent: target.dispatchEvent.bind(target) }) });
    window.addEventListener('bento:board-focus', listener);
    requestBoardFocus('w1', 'bento-reminder-r1-card');
    expect(heard).toEqual(['w1']);
    expect(takeBoardFocus('w2')).toBeNull();
    expect(takeBoardFocus('w1')).toBe('bento-reminder-r1-card');
    expect(takeBoardFocus('w1')).toBeNull();
  });
});
