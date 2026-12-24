import { describe, expect, it, vi } from 'vitest';
import { mergeEnvironments, ServiceSessionAdapter } from './ServiceSessionAdapter';
import { type SessionLaunch } from './sessionProtocol';

describe('ambiente da sessão', () => {
  it('Path e PATH são a mesma variável; o último vence com o nome que já existia', () => {
    expect(mergeEnvironments([{ Path: 'a', X: '1', Y: undefined }, { PATH: 'b', x: '2' }], ['y'])).toEqual({ Path: 'b', X: '2' });
    expect(mergeEnvironments([{ Anthropic_Api_Key: 'k', Z: '1' }], ['ANTHROPIC_API_KEY'])).toEqual({ Z: '1' });
  });
});

describe('ServiceSessionAdapter', () => {
  it('projeto por cima do Bento, pedido por cima dos dois; nada que é só do app nem o que foi removido', async () => {
    const created: SessionLaunch[] = [];
    const adapter = new ServiceSessionAdapter({
      client: { create: async (launch: SessionLaunch) => void created.push(launch), list: async () => [], kill: vi.fn() } as never,
      launchOf: async (request, env) => ({ name: request.sessionName, cwd: request.workingDirectory, env, steps: [], keepOutputOnExit: false }),
      baseEnvironment: { Path: 'C:\\base', ELECTRON_RUN_AS_NODE: '1', ANTHROPIC_API_KEY: 'segredo', A: 'bento' },
      projectEnvironment: async () => ({ Path: 'C:\\venv\\Scripts;C:\\base', A: 'projeto' })
    });
    await adapter.ensureSession({ sessionName: 'bento_a', workingDirectory: 'C:\\p', tabIndex: 3, portOffset: 30, environment: { A: 'pedido' }, unsetEnvironment: ['ANTHROPIC_API_KEY'] });
    expect(created[0]?.env).toMatchObject({ Path: 'C:\\venv\\Scripts;C:\\base', A: 'pedido', BENTO_TAB_INDEX: '3', BENTO_PORT_OFFSET: '30', PYTHONUTF8: '1' });
    expect(Object.keys(created[0]?.env ?? {}).filter((key) => /electron|anthropic/i.test(key))).toEqual([]);
  });
});
