import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type EnsureTerminalSessionRequest, type ProgramCall } from '@bento/core-domain';
import { holdFile, isRunning, openTestSessions, type TestSessions, windowsOnly } from '@bento/test-support';

/**
 * O que o resto do Bento espera das sessões de terminal, igual no tmux (Linux) e no serviço de
 * sessões (Windows): cada teste sobe o de verdade desta máquina, num endereço só dele.
 */
const open: TestSessions[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((sessions) => sessions.stop()));
});

async function setup(): Promise<{ sessions: TestSessions; request: (name: string, extra?: Partial<EnsureTerminalSessionRequest>) => EnsureTerminalSessionRequest }> {
  const sessions = await openTestSessions();
  open.push(sessions);
  return { sessions, request: (sessionName, extra = {}) => ({ sessionName, workingDirectory: sessions.dir, tabIndex: 1, portOffset: 10, ...extra }) };
}

const node = (script: string): ProgramCall => ({ program: process.execPath, args: ['-e', script] });
const WAIT = { timeout: 20_000, interval: 100 };
const FOREVER = 'setInterval(() => {}, 1000);';

describe('sessões de terminal: o contrato do Bento', { timeout: 60_000 }, () => {
  it('sem nenhuma sessão, nada roda: lista vazia, e encerrar o que não existe não é erro', async () => {
    const { sessions } = await setup();
    expect(await sessions.terminals.listSessions()).toEqual([]);
    expect(await sessions.terminals.hasSession('bento_a')).toBe(false);
    await sessions.terminals.killSession('bento_a');
    expect(await sessions.tabStates.readAll()).toEqual([]);
  });

  it('criar de novo com o mesmo nome mantém a primeira; encerrar tira da lista', async () => {
    const { sessions, request } = await setup();
    await sessions.terminals.ensureSession(request('bento_a', { command: { kind: 'program', run: node(`console.log('PRIMEIRA');${FOREVER}`) } }));
    await sessions.terminals.ensureSession(request('bento_a', { command: { kind: 'program', run: node(`console.log('SEGUNDA');${FOREVER}`) } }));
    await vi.waitFor(async () => expect(await sessions.screen('bento_a')).toContain('PRIMEIRA'), WAIT);
    expect(await sessions.screen('bento_a')).not.toContain('SEGUNDA');
    expect(await sessions.terminals.listSessions()).toEqual(['bento_a']);
    await sessions.terminals.killSession('bento_a');
    expect(await sessions.terminals.listSessions()).toEqual([]);
  });

  it('cada sessão nasce na pasta dela, com o ambiente dela: o da chamada vence e o removido não aparece', async () => {
    const { sessions, request } = await setup();
    const report = (file: string): ProgramCall =>
      node(`const e=process.env;require('fs').writeFileSync(${JSON.stringify(file)},JSON.stringify([e.BENTO_TAB_INDEX,e.BENTO_PORT_OFFSET,e.QUEM??null,e.SEGREDO_DO_APP??null,process.cwd()]));${FOREVER}`);
    process.env['SEGREDO_DO_APP'] = 'nao-pode-ir';
    sessions.terminals.setSessionEnvironment(async () => ({ QUEM: 'projeto' }));
    const folder = path.join(sessions.dir, 'pasta com ação');
    fs.mkdirSync(folder);
    try {
      for (const tab of [1, 2]) {
        await sessions.terminals.ensureSession(
          request(`bento_${tab}`, {
            tabIndex: tab,
            portOffset: tab * 20,
            workingDirectory: folder,
            ...(tab === 2 ? { environment: { QUEM: 'chamada' } } : {}),
            unsetEnvironment: ['SEGREDO_DO_APP'],
            command: { kind: 'program', run: report(path.join(sessions.dir, `env-${tab}.json`)) }
          })
        );
      }
    } finally {
      delete process.env['SEGREDO_DO_APP'];
    }
    const seen = (tab: number): unknown => JSON.parse(fs.readFileSync(path.join(sessions.dir, `env-${tab}.json`), 'utf8'));
    await vi.waitFor(() => expect([seen(1), seen(2)]).toEqual([['1', '20', 'projeto', null, folder], ['2', '40', 'chamada', null, folder]]), WAIT);
  });

  it('encerrar leva a árvore inteira, inclusive filho solto do terminal, e deixa as outras sessões', async () => {
    const { sessions, request } = await setup();
    const pids = path.join(sessions.dir, 'pids.json');
    const family = `const c=require('child_process').spawn(process.execPath,['-e',${JSON.stringify(FOREVER)}],{detached:true,stdio:'ignore',windowsHide:true});require('fs').writeFileSync(${JSON.stringify(pids)},JSON.stringify([process.pid,c.pid]));${FOREVER}`;
    await sessions.terminals.ensureSession(request('bento_a', { command: { kind: 'program', run: node(family) } }));
    await sessions.terminals.ensureSession(request('bento_b', { command: { kind: 'program', run: node(`console.log('FICO');${FOREVER}`) } }));
    const [parent = 0, child = 0] = await vi.waitFor(() => JSON.parse(fs.readFileSync(pids, 'utf8')) as number[], WAIT);
    expect([isRunning(parent), isRunning(child)]).toEqual([true, true]);
    await sessions.terminals.killSessions(['bento_a', 'bento_nao_existe']);
    await vi.waitFor(() => expect([isRunning(parent), isRunning(child)]).toEqual([false, false]), WAIT);
    expect(await sessions.terminals.listSessions()).toEqual(['bento_b']);
  });

  it('programa que sai com erro: avisa, tenta a alternativa e a sessão continua num shell', async () => {
    const { sessions, request } = await setup();
    const command = { kind: 'program', run: node('process.exit(3)'), fallback: { run: node("console.log('ALTERNATIVA')"), notice: 'não achei a conversa' } } as const;
    await sessions.terminals.ensureSession(request('bento_a_claude', { command }));
    await vi.waitFor(async () => expect(await sessions.screen('bento_a_claude')).toMatch(/não achei a conversa[\s\S]*ALTERNATIVA/), WAIT);
    await vi.waitFor(async () => expect(await sessions.tabStates.readAll()).toEqual([{ session: 'bento_a_claude', alive: true, shellInFront: true }]), WAIT);
  });

  it('programa que não existe não derruba nada: a sessão cai no shell e as outras seguem', async () => {
    const { sessions, request } = await setup();
    await sessions.terminals.ensureSession(request('bento_b', { command: { kind: 'program', run: node(`console.log('VIVA');${FOREVER}`) } }));
    await sessions.terminals.ensureSession(request('bento_a', { command: { kind: 'program', run: { program: path.join(sessions.dir, 'nao-existe'), args: [] } } }));
    await vi.waitFor(async () => expect((await sessions.tabStates.readAll()).find((state) => state.session === 'bento_a')).toMatchObject({ alive: true, shellInFront: true }), WAIT);
    await vi.waitFor(async () => expect(await sessions.screen('bento_b')).toContain('VIVA'), WAIT);
  });

  it('pasta que não existe mais: a sessão abre assim mesmo, na pasta da pessoa', async () => {
    const { sessions, request } = await setup();
    const report = path.join(sessions.dir, 'onde.txt');
    const run = node(`require('fs').writeFileSync(${JSON.stringify(report)},process.cwd());${FOREVER}`);
    await sessions.terminals.ensureSession(request('bento_a', { workingDirectory: path.join(sessions.dir, 'apagada'), command: { kind: 'program', run } }));
    await vi.waitFor(() => expect(fs.readFileSync(report, 'utf8')).toBe(os.homedir()), WAIT);
    expect(await sessions.terminals.listSessions()).toEqual(['bento_a']);
  });

  windowsOnly('nenhum programa do Windows abre em pasta com mais de 258 letras').it('pasta de caminho comprido demais: abre na da pessoa e diz por quê', async () => {
    const { sessions, request } = await setup();
    const workingDirectory = path.join(sessions.dir, ...Array.from({ length: 10 }, (_, level) => `pasta com nome comprido ${level}`));
    fs.mkdirSync(workingDirectory, { recursive: true });
    await sessions.terminals.ensureSession(request('bento_a', { workingDirectory }));
    await vi.waitFor(async () => expect(await sessions.tabStates.readAll()).toEqual([{ session: 'bento_a', alive: true, shellInFront: true }]), WAIT);
    expect(await sessions.screen('bento_a')).toContain('comprido demais para o Windows');
  });

  windowsOnly('arquivo aberto por outro programa').it('segredo do serviço preso por um instante nunca vira "nenhuma sessão aberta"', async () => {
    const { sessions, request } = await setup();
    await sessions.terminals.ensureSession(request('bento_a'));
    const token = path.join(sessions.dir, 'sock', 'bento.sock.token');
    await holdFile(token, 250, 'everything');
    expect(await sessions.terminals.listSessions()).toEqual(['bento_a']);
    const holder = await holdFile(token, 60_000, 'everything');
    await expect(sessions.terminals.listSessions()).rejects.toThrow('EBUSY');
    await holder.release();
  });

  it('arquivo acompanhado: mostra o que chega, fecha com o fim, apaga os dois e deixa a saída na tela sem processo', async () => {
    const { sessions, request } = await setup();
    const file = path.join(sessions.dir, 'saida ação.log');
    fs.writeFileSync(file, 'começo\n');
    await sessions.terminals.ensureSession(request('bento_a_cmd1', { command: { kind: 'follow', file }, keepOutputOnExit: true }));
    await vi.waitFor(async () => expect(await sessions.screen('bento_a_cmd1')).toContain('começo'), WAIT);
    fs.appendFileSync(file, 'meio \x1b[32mverde\x1b[0m\n');
    await vi.waitFor(async () => expect(await sessions.screen('bento_a_cmd1')).toContain('verde'), WAIT);
    fs.writeFileSync(`${file}.done`, '✓ terminou\n');
    await vi.waitFor(async () => expect(await sessions.tabStates.readAll()).toMatchObject([{ session: 'bento_a_cmd1', alive: false }]), WAIT);
    expect(await sessions.screen('bento_a_cmd1')).toMatch(/começo *\r?\n.*meio .*verde[\s\S]*✓ terminou/);
    expect([fs.existsSync(file), fs.existsSync(`${file}.done`)]).toEqual([false, false]);
    expect(await sessions.terminals.listSessions()).toEqual(['bento_a_cmd1']);
  });

  it('rodar de novo: pasta e comando no topo, aspas e $ intactos, código de saída no fim', async () => {
    const { sessions, request } = await setup();
    const command = `X=7; printf '%s\\n' "it's \${X}ação" && exit 3`;
    await sessions.terminals.ensureSession(request('bento_a_cmd2', { command: { kind: 'rerun', cwd: sessions.dir, command, typedIn: 'claude' }, keepOutputOnExit: true }));
    await vi.waitFor(async () => expect(await sessions.screen('bento_a_cmd2')).toContain('● fim (código 3)'), WAIT);
    const screen = await sessions.screen('bento_a_cmd2');
    expect(screen).toContain(sessions.dir);
    expect(screen).toContain(command);
    expect(screen).toMatch(/^.*it's 7ação/m);
  });

  it('volta depois de reiniciar: a foto aparece e o shell abre depois dela; terminal de comando fica só com a tela', async () => {
    const { sessions, request } = await setup();
    const replayFile = path.join(sessions.dir, "foto d'ela.txt");
    fs.writeFileSync(replayFile, 'tela \x1b[31mguardada\x1b[0m\nsegunda linha\n');
    await sessions.terminals.ensureSession(request('bento_a', { replayFile }));
    await sessions.terminals.ensureSession(request('bento_a_cmd1', { replayFile, keepOutputOnExit: true }));
    await vi.waitFor(async () => expect(await sessions.tabStates.readAll()).toHaveLength(2), WAIT);
    await vi.waitFor(async () => {
      const states = new Map((await sessions.tabStates.readAll()).map((state) => [state.session, state]));
      expect([states.get('bento_a')?.alive, states.get('bento_a_cmd1')?.alive]).toEqual([true, false]);
      expect(await sessions.screen('bento_a')).toMatch(/guardada[\s\S]*segunda linha[\s\S]*\S/);
      expect(await sessions.screen('bento_a_cmd1')).toMatch(/guardada[\s\S]*segunda linha/);
    }, WAIT);
  });

  it('Claude em execução é o programa da sessão `_claude`; quando ele sai, sobra o shell', async () => {
    const { sessions, request } = await setup();
    const flag = path.join(sessions.dir, 'sair');
    // No Linux quem conta é o nome do processo; aqui basta o fim, que é igual nos dois.
    const program = node(`const t=setInterval(()=>{if(require('fs').existsSync(${JSON.stringify(flag)}))process.exit(0)},50)`);
    await sessions.terminals.ensureSession(request('bento_a_claude', { command: { kind: 'program', run: program } }));
    await vi.waitFor(async () => expect((await sessions.agentProbe.probeAll(['bento_a'])).get('bento_a')).toMatchObject({ sessionExists: true }), WAIT);
    expect((await sessions.tabStates.readAll())[0]?.shellInFront).toBe(false);
    fs.writeFileSync(flag, '');
    await vi.waitFor(async () => expect((await sessions.tabStates.readAll())[0]?.shellInFront).toBe(true), WAIT);
    expect((await sessions.agentProbe.probeAll(['bento_a'])).get('bento_a')?.claudeRunning).toBe(false);
  });
});
