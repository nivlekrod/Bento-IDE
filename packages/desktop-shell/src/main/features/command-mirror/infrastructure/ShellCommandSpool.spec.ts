import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { holdFile, windowsOnly } from '@bento/test-support';
import { CommandHistory } from './CommandHistory';
import { ShellCommandSpool } from './ShellCommandSpool';

const A = '4009f594-754f-4b1e-8ada-ea59845b222e';
const B = '3a8b6ca1-0e32-44d5-a270-2d904d7af4f0';
const line = (...fields: string[]): string => fields.map((field) => `${field}\0`).join('');

let root: string;
let spool: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-spool-'));
  spool = path.join(root, 'spool');
  fs.mkdirSync(spool, { mode: 0o700 });
});

afterEach(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

function setup() {
  const scrub = async (_tabId: string, text: string) => text.split('hunter2').join('<segredo:SENHA>');
  const history = new CommandHistory({ root: path.join(root, 'history'), scrub });
  const recorded: string[] = [];
  const spooler = new ShellCommandSpool({
    directory: spool,
    history,
    tabOfSession: async (session) => ({ bento_api_1_ab12: 'tab-1', bento_web_2_cd34: 'tab-2' })[session] ?? null,
    recorded: (tabId) => recorded.push(tabId),
    now: () => 5_000
  });
  return { history, spooler, recorded };
}

describe('ShellCommandSpool', () => {
  it('começo entra como rodando (sem "Religar sozinho"); o fim troca o mesmo registro', async () => {
    const { history, spooler, recorded } = setup();
    fs.writeFileSync(path.join(spool, 'bento_api_1_ab12.100'), line('S', A, '', '/proj', 'yarn dev --token hunter2'), { mode: 0o600 });
    await spooler.drain();
    expect(await history.list('tab-1')).toMatchObject([
      { id: A, command: 'yarn dev --token <segredo:SENHA>', cwd: '/proj', status: 'rodando', startedAt: 5_000, origin: 'terminal', autoRestart: false }
    ]);
    fs.writeFileSync(path.join(spool, 'bento_api_1_ab12.100'), line('E', A, '130', '', '') + line('S', B, '4000', '/proj', 'false') + line('E', B, '1', '7', ''));
    await spooler.drain();
    expect(await history.list('tab-1')).toMatchObject([
      { id: B, status: 'erro', exitCode: 1, durationMs: 7, startedAt: 4_000 },
      { id: A, status: 'interrompido', exitCode: 130, durationMs: 0 }
    ]);
    expect(recorded).toEqual(['tab-1', 'tab-1']);
    expect(fs.readdirSync(spool)).toEqual([]);
  });

  it('aba que não existe mais: o arquivo sai sem gravar nada; fim sem começo é ignorado', async () => {
    const { history, spooler, recorded } = setup();
    fs.writeFileSync(path.join(spool, 'bento_fechada_2_cd34.200'), line('S', A, '', '/proj', 'ls'));
    fs.writeFileSync(path.join(spool, 'bento_api_1_ab12.100'), line('E', B, '0', '1', ''));
    fs.writeFileSync(path.join(spool, 'outro-arquivo.txt'), 'x');
    await spooler.drain();
    expect(await history.list('tab-1')).toEqual([]);
    expect(recorded).toEqual([]);
    expect(fs.readdirSync(spool)).toEqual(['outro-arquivo.txt']);
  });
});

windowsOnly('arquivo aberto por outro programa').describe('fila com arquivo preso por outro programa', { timeout: 30_000 }, () => {
  const claimed = (name: string, order: number): string => path.join(spool, `${name}.lendo-${String(order).padStart(19, '0')}`);

  it('preso por um instante: o comando entra na mesma volta', async () => {
    const { history, spooler, recorded } = setup();
    fs.writeFileSync(claimed('bento_api_1_ab12.100', 1), line('S', A, '1000', '/proj', 'yarn dev'));
    await holdFile(claimed('bento_api_1_ab12.100', 1), 250, 'everything');
    await spooler.drain();
    expect(await history.list('tab-1')).toMatchObject([{ id: A, status: 'rodando' }]);
    expect(recorded).toEqual(['tab-1']);
    expect(fs.readdirSync(spool)).toEqual([]);
  });

  it('preso por mais tempo: os outros terminais seguem, e o fim do comando dele espera o começo', async () => {
    const { history, spooler, recorded } = setup();
    fs.writeFileSync(claimed('bento_api_1_ab12.100', 1), line('S', A, '1000', '/proj', 'yarn dev'));
    fs.writeFileSync(claimed('bento_api_1_ab12.100', 2), line('E', A, '0', '9', ''));
    fs.writeFileSync(claimed('bento_web_2_cd34.200', 3), line('S', B, '2000', '/proj', 'ls'));
    const holder = await holdFile(claimed('bento_api_1_ab12.100', 1), 60_000, 'everything');
    await spooler.drain();
    expect(await history.list('tab-2')).toMatchObject([{ id: B }]);
    expect(recorded).toEqual(['tab-2']);
    expect(fs.readdirSync(spool)).toHaveLength(2);
    await holder.release();
    await spooler.drain();
    expect(await history.list('tab-1')).toMatchObject([{ id: A, status: 'ok', durationMs: 9 }]);
    expect(fs.readdirSync(spool)).toEqual([]);
  });
});
