import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectMode, holdFile, windowsOnly } from '@bento/test-support';
import { ClaudeTerminalLauncher } from './ClaudeTerminalLauncher';
import { type ClaudeLaunchStamps, trackClaudeLaunch } from './claudeLaunchStamp';
import { type ClaudeLaunchStamp, JsonFileClaudeLaunchRepository } from './JsonFileClaudeLaunchRepository';

const CURRENT: ClaudeLaunchStamp = { appVersion: '0.1.45', tools: 'novo' };
const TAB = { tabId: 'tab-1', tmuxSessionName: 'bento_proj_1_ab12', workspaceDirectory: os.tmpdir(), index: 1, portOffset: 0 };

function memoryStamps(initial: Record<string, ClaudeLaunchStamp> = {}): ClaudeLaunchStamps & { readonly saved: Record<string, ClaudeLaunchStamp> } {
  const saved = { ...initial };
  return {
    current: CURRENT,
    saved,
    read: async (tabId) => saved[tabId] ?? null,
    write: async (tabId, stamp) => {
      saved[tabId] = stamp;
    }
  };
}

describe('Com que Bento o Claude da aba abriu (R75)', () => {
  it('Claude que nasce agora ganha a marca deste Bento e fica em dia', async () => {
    const stamps = memoryStamps();
    expect(await trackClaudeLaunch(stamps, 't1', true)).toBeNull();
    expect(stamps.saved['t1']).toEqual(CURRENT);
    expect(await trackClaudeLaunch(stamps, 't1', false)).toBeNull();
  });

  it('Claude vivo de antes: outro catálogo devolve a versão; sem marca, "anterior"; só versão nova não conta', async () => {
    const stamps = memoryStamps({ velho: { appVersion: '0.1.44', tools: 'antigo' }, igual: { appVersion: '0.1.44', tools: 'novo' } });
    expect(await trackClaudeLaunch(stamps, 'velho', false)).toBe('0.1.44');
    expect(await trackClaudeLaunch(stamps, 'sem-marca', false)).toBe('anterior');
    expect(await trackClaudeLaunch(stamps, 'igual', false)).toBeNull();
    expect(await trackClaudeLaunch(undefined, 'velho', false)).toBeNull();
  });

  it('falha ao ler ou gravar a marca nunca vira aviso nem impede o Claude', async () => {
    const broken: ClaudeLaunchStamps = { current: CURRENT, read: () => Promise.reject(new Error('x')), write: () => Promise.reject(new Error('x')) };
    expect(await trackClaudeLaunch(broken, 't1', false)).toBeNull();
    expect(await trackClaudeLaunch(broken, 't1', true)).toBeNull();
  });

  it('no launcher: sessão que já existia avisa; ↺ recria e grava a marca nova', async () => {
    const stamps = memoryStamps({ 'tab-1': { appVersion: '0.1.44', tools: 'antigo' } });
    let alive = true;
    const launcher = new ClaudeTerminalLauncher({
      terminalGateway: { ensureSession: async () => undefined, killSession: async () => void (alive = false) },
      sessionExists: async () => alive,
      socketPath: '/run/bento.sock',
      findClaudeBinary: async () => '/usr/bin/claude',
      getActiveAccount: async () => null,
      launches: stamps
    });
    expect((await launcher.prepare(TAB)).toolsOutdated).toBe('0.1.44');
    expect((await launcher.prepare(TAB, true, true)).toolsOutdated).toBeNull();
    expect(stamps.saved['tab-1']).toEqual(CURRENT);
  });

  it('arquivo 0600 só com versão e hash; aba fechada sai; estragado = sem marcas', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-claude-launches-'));
    const file = path.join(dir, 'cfg', 'claude-launches.json');
    const repo = new JsonFileClaudeLaunchRepository(file);
    expect(await repo.read('t1')).toBeNull();
    await Promise.all([repo.write('t1', CURRENT), repo.write('t2', { appVersion: '0.1.44', tools: 'antigo' })]);
    expectMode(file, 0o600);
    expect(await new JsonFileClaudeLaunchRepository(file).read('t2')).toEqual({ appVersion: '0.1.44', tools: 'antigo' });
    await repo.forgetExcept(new Set(['t1']));
    expect(JSON.parse(await fs.readFile(file, 'utf-8'))).toEqual({ version: 1, tabs: { t1: CURRENT } });
    await fs.writeFile(file, 'estragado');
    expect(await new JsonFileClaudeLaunchRepository(file).read('t1')).toBeNull();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});

windowsOnly('arquivo aberto por outro programa').it('marcas presas por um instante: gravar a de uma aba não apaga a das outras', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-launches-'));
  const file = path.join(dir, 'claude-launches.json');
  await new JsonFileClaudeLaunchRepository(file).write('tab-1', CURRENT);
  await holdFile(file, 250, 'everything');
  await new JsonFileClaudeLaunchRepository(file).write('tab-2', CURRENT);
  expect(await new JsonFileClaudeLaunchRepository(file).read('tab-1')).toEqual(CURRENT);
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}, 30_000);
