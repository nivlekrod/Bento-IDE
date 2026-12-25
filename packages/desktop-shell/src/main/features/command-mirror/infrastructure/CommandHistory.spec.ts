import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectMode, holdFile, windowsOnly } from '@bento/test-support';
import { CommandHistory, type CommandRecord } from './CommandHistory';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-history-'));
});

afterEach(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const RECORD: CommandRecord = { startedAt: 1000, command: 'npm test', cwd: '/proj', status: 'ok', exitCode: 0, durationMs: 1200 };

function history(options: { readonly maxOutputBytes?: number; readonly maxTabBytes?: number; readonly maxTabEntries?: number } = {}): CommandHistory {
  const secrets: Record<string, string> = { SENHA_QA: 'hunter2-qa' };
  const scrub = async (_tabId: string, text: string) =>
    Object.entries(secrets).reduce((out, [key, value]) => out.split(value).join(`<segredo:${key}>`), text);
  return new CommandHistory({ root: path.join(root, 'command-history'), scrub, ...options });
}

describe('CommandHistory', () => {
  it('grava lista e saída (0600, pasta 0700) e devolve do mais novo para o mais antigo', async () => {
    const store = history();
    await store.record('tab-1', RECORD, 'passou\n');
    await store.record('tab-1', { ...RECORD, command: 'npm run build', status: 'erro', exitCode: 2 }, 'falhou\n');
    const entries = await store.list('tab-1');

    expect(entries.map((entry) => entry.command)).toEqual(['npm run build', 'npm test']);
    expect(entries[0]).toMatchObject({ status: 'erro', exitCode: 2, truncated: false });
    expect(await store.output('tab-1', entries[1]?.id ?? '')).toBe('passou\n');
    const dir = path.join(root, 'command-history', 'tab-1');
    expectMode(dir, 0o700);
    for (const name of fs.readdirSync(dir)) {
      expectMode(path.join(dir, name), 0o600);
    }
  });

  it('guarda só o fim da saída grande e marca como cortada', async () => {
    const store = history({ maxOutputBytes: 10 });
    await store.record('tab-1', RECORD, 'começo-longo-0123456789');
    const [entry] = await store.list('tab-1');
    expect(entry?.truncated).toBe(true);
    expect(await store.output('tab-1', entry?.id ?? '')).toBe('0123456789');
  });

  it('acima do limite da aba, o comando mais antigo sai primeiro', async () => {
    const store = history({ maxTabBytes: 25 });
    for (const n of [1, 2, 3]) {
      await store.record('tab-1', { ...RECORD, command: `cmd ${n}` }, 'x'.repeat(10));
    }
    const entries = await store.list('tab-1');
    expect(entries.map((entry) => entry.command)).toEqual(['cmd 3', 'cmd 2']);
    expect(fs.readdirSync(path.join(root, 'command-history', 'tab-1')).filter((name) => name.endsWith('.log'))).toHaveLength(2);
  });

  it('troca segredos da aba no comando e na saída antes de gravar', async () => {
    const store = history();
    await store.record('tab-1', { ...RECORD, command: 'login --senha hunter2-qa' }, 'usando hunter2-qa\n');
    const [entry] = await store.list('tab-1');
    expect(entry?.command).toBe('login --senha <segredo:SENHA_QA>');
    expect(await store.output('tab-1', entry?.id ?? '')).toBe('usando <segredo:SENHA_QA>\n');
    const raw = fs.readdirSync(path.join(root, 'command-history', 'tab-1')).map((name) => fs.readFileSync(path.join(root, 'command-history', 'tab-1', name), 'utf8'));
    expect(raw.join('')).not.toContain('hunter2-qa');
  });

  it('fechar a aba apaga o histórico; na abertura sai o de abas que não existem mais', async () => {
    const store = history();
    for (const tab of ['tab-1', 'tab-2', 'tab-3']) {
      await store.record(tab, RECORD, 'ok\n');
    }
    await store.remove('tab-1');
    expect(await store.list('tab-1')).toEqual([]);
    expect(await store.pruneExcept(new Set(['tab-2']))).toBe(1);
    expect(fs.readdirSync(path.join(root, 'command-history'))).toEqual(['tab-2']);
  });

  it('id de aba ou de comando fora do formato não lê nem grava fora da pasta', async () => {
    const store = history();
    await store.record('../fora', RECORD, 'x');
    expect(fs.existsSync(path.join(root, 'fora'))).toBe(false);
    expect(await store.list('../fora')).toEqual([]);
    await store.record('tab-1', RECORD, 'x');
    expect(await store.output('tab-1', '../../comandos')).toBeNull();
  });

  it('comando entra como rodando já no começo e o fim troca o mesmo registro, sem perder "Religar sozinho"', async () => {
    const store = history();
    const id = await store.begin('tab-1', { startedAt: 5, command: 'npm run dev', cwd: '/proj' });
    expect(await store.list('tab-1')).toMatchObject([{ id, status: 'rodando', exitCode: null, autoRestart: false, autoRestartAllowed: true }]);
    expect(await store.setAutoRestart('tab-1', id, true)).toBe(true);
    await store.record('tab-1', { ...RECORD, command: 'npm run dev', status: 'erro', exitCode: 1 }, 'caiu\n', id);
    const entries = await store.list('tab-1');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ id, status: 'erro', exitCode: 1, autoRestart: true });
    expect(await store.output('tab-1', id)).toBe('caiu\n');
  });

  it('"Religar sozinho" é recusado nos perigosos, mesmo pedido no começo; status de vários muda de uma vez', async () => {
    const store = history();
    const migration = await store.begin('tab-1', { startedAt: 1, command: 'npx prisma migrate dev', cwd: '/proj', autoRestart: true });
    const dev = await store.begin('tab-1', { startedAt: 2, command: 'npm run dev', cwd: '/proj', autoRestart: true });
    expect(await store.setAutoRestart('tab-1', migration, true)).toBe(false);
    expect(await store.setAutoRestart('tab-1', migration, false)).toBe(true);
    await store.settle('tab-1', [migration, dev], 'desligado');
    const byId = new Map((await store.list('tab-1')).map((entry) => [entry.id, entry]));
    expect(byId.get(migration)).toMatchObject({ status: 'desligado', autoRestart: false, autoRestartAllowed: false });
    expect(byId.get(dev)).toMatchObject({ status: 'desligado', autoRestart: true, autoRestartAllowed: true });
    expect(await store.entry('tab-1', dev)).toMatchObject({ command: 'npm run dev' });
  });
  it('acima do limite de comandos da aba, os mais antigos saem (terminal comum grava cada linha)', async () => {
    const store = history({ maxTabEntries: 3 });
    for (const command of ['a', 'b', 'c', 'd', 'e']) {
      await store.record('tab-1', { ...RECORD, command }, '');
    }
    expect((await store.list('tab-1')).map((entry) => entry.command)).toEqual(['e', 'd', 'c']);
  });
});

windowsOnly('arquivo aberto por outro programa').describe('histórico com a lista presa por outro programa', { timeout: 30_000 }, () => {
  it('presa por um instante: comando novo, fim de comando e troca de status entram, e nada do que havia some', async () => {
    const store = history();
    const list = path.join(root, 'command-history', 'tab-1', 'comandos.jsonl');
    const dev = await store.begin('tab-1', { startedAt: 1, command: 'npm run dev', cwd: '/proj' });
    await holdFile(list, 250);
    await store.record('tab-1', RECORD, 'passou\n');
    await holdFile(list, 250, 'everything');
    await store.record('tab-1', { ...RECORD, command: 'npm run dev', status: 'erro', exitCode: 1 }, 'caiu\n', dev);
    await holdFile(list, 250, 'everything');
    await store.settle('tab-1', [dev], 'desligado');
    expect((await store.list('tab-1')).map((entry) => [entry.command, entry.status])).toEqual([['npm test', 'ok'], ['npm run dev', 'desligado']]);
  });
});
