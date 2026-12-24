import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type AgentProbe, type TaskTabStatus } from '@bento/core-domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectMode, type PosixSession, posixSession } from '@bento/test-support';
import { ClaudeHibernation } from './ClaudeHibernation';
import { buildClaudeCommand, ClaudeTerminalLauncher } from './ClaudeTerminalLauncher';
import { posixScript } from './posixSessionScript';

const NOW = 2_000_000;
let dir = '';
let markFile = '';

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-hibernation-'));
  markFile = path.join(dir, 'bento', 'claude-resume.json');
});

afterEach(async () => {
  await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function probeOf(lastActivityEpochSec: number, paneTitle = '✳ Revisar PR'): AgentProbe {
  return { sessionExists: true, claudeRunning: true, paneTitle, lastActivityEpochSec };
}

function hibernationWith(tabs: Array<[string, TaskTabStatus, AgentProbe]>) {
  const killed: string[] = [];
  const asked: string[][] = [];
  const closedTerminals: string[] = [];
  const hibernation = new ClaudeHibernation({
    listTabs: async () => tabs.map(([tmuxSessionName, status]) => ({ id: `id-${tmuxSessionName}`, tmuxSessionName, status })),
    closeCommandTerminals: async (tabId) => void closedTerminals.push(tabId),
    probe: {
      probeAll: async (names) => {
        asked.push([...names]);
        return new Map(tabs.filter(([name]) => names.includes(name)).map(([name, , probe]) => [name, probe]));
      }
    },
    killSession: async (name) => void killed.push(name),
    markFile,
    nowSec: () => NOW
  });
  return { hibernation, killed, asked, closedTerminals };
}

describe('ClaudeHibernation', () => {
  it('encerra só o Claude parado de aba hibernada (e os terminais de comando dela) e marca para retomar uma vez', async () => {
    const { hibernation, killed, asked, closedTerminals } = hibernationWith([
      ['bento_parada', 'hibernated', probeOf(NOW - 3 * 3600)],
      ['bento_trabalhando', 'hibernated', probeOf(NOW - 3 * 3600, '⠋ Rodando')],
      ['bento_ativa', 'active', probeOf(NOW - 3 * 3600)]
    ]);

    expect(await hibernation.sweep()).toEqual(['bento_parada']);
    expect(asked).toEqual([['bento_parada', 'bento_trabalhando']]);
    expect(killed).toEqual(['bento_parada_claude']);
    expect(closedTerminals).toEqual(['id-bento_parada']);
    expectMode(markFile, 0o600);
    expectMode(path.dirname(markFile), 0o700);

    expect(await hibernation.takeResume('bento_ativa')).toBe(false);
    expect(await hibernation.takeResume('bento_parada')).toBe(true);
    expect(await hibernation.takeResume('bento_parada')).toBe(false);
  });

  it('sem aba hibernada não sonda nada; arquivo de marcas ausente ou quebrado = sem marca', async () => {
    const { hibernation, asked } = hibernationWith([['bento_ativa', 'active', probeOf(0)]]);
    expect(await hibernation.sweep()).toEqual([]);
    expect(asked).toEqual([]);
    expect(await hibernation.takeResume('bento_ativa')).toBe(false);
    fs.mkdirSync(path.dirname(markFile), { recursive: true });
    fs.writeFileSync(markFile, '{quebrado');
    expect(await hibernation.takeResume('bento_ativa')).toBe(false);
  });

  it('start/stop não deixam timer preso', () => {
    const { hibernation } = hibernationWith([]);
    hibernation.start(60_000);
    hibernation.start(60_000);
    hibernation.stop();
    hibernation.stop();
  });
});

describe('retomada com --continue', () => {
  const ON = { browserEnabled: true, blockCompetingBrowsers: false, commandMirror: true, mirrorReadOnlyCommands: false, browserLean: false, hotRelease: false, restoreAfterReboot: true, autoInstallSkills: false };

  it('buildClaudeCommand com resume tenta --continue e, sem conversa, abre uma nova', () => {
    const command = posixScript(buildClaudeCommand('/usr/bin/claude', null, ON, { resume: true }));
    expect(command).toBe(`'/usr/bin/claude' '--continue' || '/usr/bin/claude'; exec "\${SHELL:-sh}" -l`);
    expect(posixScript(buildClaudeCommand('/usr/bin/claude', null, ON))).not.toContain('--continue');
  });

  it('o launcher só retoma quando a sessão do Claude vai nascer e a marca existe', async () => {
    const calls: PosixSession[] = [];
    const marks = new Set(['bento_proj_1_ab12']);
    let exists = true;
    const launcher = new ClaudeTerminalLauncher({
      terminalGateway: { ensureSession: async (request) => void calls.push(posixSession(request)), killSession: async () => undefined },
      sessionExists: async () => exists,
      socketPath: '/run/bento.sock',
      findClaudeBinary: async () => '/usr/bin/claude',
      getActiveAccount: async () => null,
      takeResume: async (name) => marks.delete(name)
    });
    const tab = { tabId: 'tab-1', tmuxSessionName: 'bento_proj_1_ab12', workspaceDirectory: os.tmpdir(), index: 1, portOffset: 0 };

    await launcher.prepare(tab);
    expect(calls[0]?.command).not.toContain('--continue');
    expect(marks.size).toBe(1);

    exists = false;
    await launcher.prepare(tab);
    expect(calls[1]?.command).toContain(`'--continue'`);
    expect(marks.size).toBe(0);
  });

  it('conversa aberta pelo Bento volta sozinha quando o tmux some (reinício do PC); ↺ e /exit não retomam', async () => {
    const calls: PosixSession[] = [];
    const { hibernation } = hibernationWith([['bento_proj_1_ab12', 'active', probeOf(NOW)]]);
    let exists = false;
    let claudeRunning = true;
    const launcher = new ClaudeTerminalLauncher({
      terminalGateway: { ensureSession: async (request) => void calls.push(posixSession(request)), killSession: async () => undefined },
      sessionExists: async () => exists,
      isClaudeRunning: async () => claudeRunning,
      socketPath: '/run/bento.sock',
      findClaudeBinary: async () => '/usr/bin/claude',
      getActiveAccount: async () => null,
      resumeLinks: { mark: (name) => hibernation.markLinked(name), isLinked: (name) => hibernation.isLinked(name) }
    });
    const tab = { tabId: 'tab-1', tmuxSessionName: 'bento_proj_1_ab12', workspaceDirectory: os.tmpdir(), index: 1, portOffset: 0 };

    await launcher.prepare(tab);
    expect(calls[0]?.command).not.toContain('--continue');
    expect(await hibernation.isLinked('bento_proj_1_ab12')).toBe(true);

    await launcher.prepare(tab);
    expect(calls[1]?.command).toContain(`'--continue'`);

    exists = true;
    claudeRunning = false;
    await launcher.prepare(tab);
    expect(calls[2]?.command).not.toContain('--continue');
    await launcher.prepare(tab, true);
    expect(calls[3]?.command).not.toContain('--continue');
  });

  it('aba fechada perde a marca de conversa; a marca de hibernação continua', async () => {
    const { hibernation } = hibernationWith([['bento_proj_2_cd34', 'active', probeOf(NOW)]]);
    await hibernation.markLinked('bento_proj_1_ab12');
    await hibernation.markLinked('bento_proj_2_cd34');
    await hibernation.sweep();
    expect(await hibernation.isLinked('bento_proj_1_ab12')).toBe(false);
    expect(await hibernation.isLinked('bento_proj_2_cd34')).toBe(true);
  });

  it('com id da aba: abre com --session-id e retoma a conversa da própria aba com --resume (aviso se sumiu)', async () => {
    const calls: PosixSession[] = [];
    const ids = new Map<string, string>();
    const marks = new Set<string>();
    const launcher = new ClaudeTerminalLauncher({
      terminalGateway: { ensureSession: async (request) => void calls.push(posixSession(request)), killSession: async () => undefined },
      sessionExists: async () => false,
      socketPath: '/run/bento.sock',
      findClaudeBinary: async () => '/usr/bin/claude',
      getActiveAccount: async () => null,
      takeResume: async (name) => marks.delete(name),
      conversations: { get: async (tabId) => ids.get(tabId) ?? null, set: async (tabId, id) => void ids.set(tabId, id) },
      newSessionId: () => `00000000-0000-4000-8000-00000000000${calls.length + 1}`
    });
    const tab = (n: number) => ({ tabId: `tab-${n}`, tmuxSessionName: `bento_proj_${n}_ab12`, workspaceDirectory: os.tmpdir(), index: n, portOffset: 0 });

    await launcher.prepare(tab(1));
    await launcher.prepare(tab(2));
    expect(calls[0]?.command).toContain(`'--session-id' '00000000-0000-4000-8000-000000000001'`);
    expect(ids.get('tab-2')).toBe('00000000-0000-4000-8000-000000000002');

    // Duas abas na mesma pasta: cada uma volta à própria conversa, não à mais recente da pasta.
    marks.add('bento_proj_1_ab12');
    await launcher.prepare(tab(1));
    expect(calls[2]?.command).toContain(`'--resume' '00000000-0000-4000-8000-000000000001'`);
    expect(calls[2]?.command).not.toContain('--continue');
    expect(calls[2]?.command).toContain('A conversa anterior desta aba não foi encontrada');
    expect(ids.get('tab-1')).toBe('00000000-0000-4000-8000-000000000001');
  });

  it('buildClaudeCommand: --resume com fallback avisado; sem id, o --continue de antes', () => {
    const command = posixScript(buildClaudeCommand('/usr/bin/claude', null, ON, { resume: true, resumeId: 'r-1', sessionId: 'n-1' }));
    expect(command).toBe(
      `'/usr/bin/claude' '--resume' 'r-1' || { printf '\\n%s\\n\\n' 'A conversa anterior desta aba não foi encontrada; abrindo uma nova.'; '/usr/bin/claude' '--session-id' 'n-1'; }; exec "\${SHELL:-sh}" -l`
    );
    expect(posixScript(buildClaudeCommand('/usr/bin/claude', null, ON, { resume: true, sessionId: 'n-1' }))).toBe(`'/usr/bin/claude' '--continue' || '/usr/bin/claude' '--session-id' 'n-1'; exec "\${SHELL:-sh}" -l`);
  });
});
