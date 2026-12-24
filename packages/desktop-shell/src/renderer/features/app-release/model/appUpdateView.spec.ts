import { describe, expect, it } from 'vitest';
import { restartTooltip, versionToAnnounce } from './appUpdateView';

describe('Versão nova no ↺ do Claude (R75)', () => {
  it('só anuncia a versão baixada que é diferente da que roda', () => {
    expect(versionToAnnounce(null)).toBeNull();
    expect(versionToAnnounce({ running: '0.1.44', pending: null, byHand: false })).toBeNull();
    expect(versionToAnnounce({ running: '0.1.45', pending: '0.1.45', byHand: false })).toBeNull();
    expect(versionToAnnounce({ running: '0.1.44', pending: '0.1.46', byHand: false })).toBe('0.1.46');
  });

  it('a dica diz a versão e que reinicia no mesmo lugar; reiniciando e falha mudam a dica', () => {
    const base = { pending: '0.1.46', byHand: false, restarting: false, error: null };
    expect(restartTooltip(base)).toBe('Bento v0.1.46 pronto. Clique para reiniciar o Bento no mesmo lugar (terminais e Claude seguem rodando).');
    expect(restartTooltip({ ...base, byHand: true })).toBe('Bento v0.1.46 disponível. Clique para abrir a página de download.');
    expect(restartTooltip({ ...base, restarting: true })).toContain('Reiniciando');
    expect(restartTooltip({ ...base, error: 'Não deu para guardar onde você estava' })).toBe('Não reiniciou: Não deu para guardar onde você estava');
  });
});
