import { describe, expect, it } from 'vitest';
import { type CdpConnection, type CdpParams } from './CdpConnection';
import { ScreencastSession } from './ScreencastSession';

/** Navegador com uma página; `gaps` = o que cada medição de janela menos página devolve, na ordem. */
function browserMeasuring(gaps: ReadonlyArray<readonly [number, number]>) {
  const bounds: unknown[] = [];
  const answers: Record<string, () => CdpParams> = {
    'Target.getTargets': () => ({ targetInfos: [{ targetId: 'p', type: 'page', url: 'http://localhost/', title: '' }] }),
    'Target.attachToTarget': () => ({ sessionId: 's' }),
    'Browser.getWindowForTarget': () => ({ windowId: 1 }),
    'Runtime.evaluate': () => ({ result: { value: gaps[Math.min(bounds.length, gaps.length - 1)] } })
  };
  const cdp = {
    onEvent: () => () => undefined,
    send: async (method: string, params: CdpParams = {}) => {
      if (method === 'Browser.setWindowBounds') {
        const { width, height } = params.bounds as { width: number; height: number };
        bounds.push([width, height]);
      }
      return answers[method]?.() ?? {};
    }
  };
  return { bounds, cdp: cdp as unknown as CdpConnection };
}

describe('ScreencastSession: tamanho da janela', () => {
  it('medida feita no meio de um redimensionamento não vale: a barra da janela é a da primeira medida', async () => {
    // Encolhendo dá negativo (a janela ficaria com -348 px e a página, invisível); crescendo dá grande demais.
    const { bounds, cdp } = browserMeasuring([[16, 95], [-748, -310], [516, 395]]);
    const session = new ScreencastSession(cdp, { width: 1000, height: 700 }, () => undefined);
    await session.start();
    await session.resize({ width: 400, height: 300 });
    await session.resize({ width: 900, height: 600 });
    expect(bounds).toEqual([[1016, 795], [416, 395], [916, 695]]);
  });

  it('primeira medida ruim nunca encolhe a janela além do pedido e não é guardada', async () => {
    const { bounds, cdp } = browserMeasuring([[-748, -310], [16, 95]]);
    const session = new ScreencastSession(cdp, { width: 400, height: 300 }, () => undefined);
    await session.start();
    await session.resize({ width: 500, height: 400 });
    expect(bounds).toEqual([[400, 300], [516, 495]]);
  });
});
