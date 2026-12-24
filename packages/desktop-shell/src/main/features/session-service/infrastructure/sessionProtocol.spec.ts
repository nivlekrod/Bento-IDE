import { describe, expect, it } from 'vitest';
import { encodeMessage, messageReader, proofOf, sameProof } from './sessionProtocol';

describe('conversa com o serviço de sessões', () => {
  it('mensagens chegam inteiras, em qualquer pedaço que o pipe entregue', () => {
    const messages = [{ data: 'a\nb "ação" ✓' }, { result: null }, { data: 'x'.repeat(5000) }];
    const text = messages.map(encodeMessage).join('');
    for (const size of [1, 7, 4096, text.length]) {
      const received: unknown[] = [];
      const read = messageReader((message) => received.push(message));
      for (let at = 0; at < text.length; at += size) {
        read(text.slice(at, at + size));
      }
      expect(received).toEqual(messages);
    }
  });

  it('a prova de um lado não serve para o outro, nem para outra ligação, nem com outro segredo', () => {
    const service = proofOf('segredo', 'service', 'c1', 's1');
    expect(sameProof(service, proofOf('segredo', 'service', 'c1', 's1'))).toBe(true);
    const others = [proofOf('segredo', 'client', 'c1', 's1'), proofOf('segredo', 'service', 'c1', 's2'), proofOf('outro', 'service', 'c1', 's1'), undefined, ''];
    expect(others.map((proof) => sameProof(service, proof))).toEqual(others.map(() => false));
  });
});
