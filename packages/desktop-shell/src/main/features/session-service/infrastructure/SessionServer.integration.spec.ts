import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Terminal } from '@xterm/headless';
import { afterEach, expect, it, vi } from 'vitest';
import { bundleForTest, connectToService, isRunning, openTestSessions, sessionServiceEntry, type SessionViewer, testRunningProcesses, type TestSessions, windowsOnly } from '@bento/test-support';
import { type SessionAddress, sessionAddressOf } from './sessionAddress';
import { encodeMessage, messageReader, proofOf, type SessionLaunch } from './sessionProtocol';
import { SessionServer } from './SessionServer';
import { SessionServiceClient } from './SessionServiceClient';

const { describe } = windowsOnly('o serviço de sessões e o console do Windows (ConPTY); no Linux é o tmux');
const WAIT = { timeout: 20_000, interval: 50 };
const FOREVER = 'setInterval(() => {}, 1000);';
const SIZE = { cols: 100, rows: 30 };

const opened: TestSessions[] = [];
const sockets: net.Socket[] = [];

afterEach(async () => {
  sockets.splice(0).forEach((socket) => socket.destroy());
  await Promise.all(opened.splice(0).map((sessions) => sessions.stop()));
});

async function setup(): Promise<{ sessions: TestSessions; address: SessionAddress; client: SessionServiceClient; launch: (name: string, script: string, extra?: Partial<SessionLaunch>) => SessionLaunch }> {
  const sessions = await openTestSessions();
  opened.push(sessions);
  const address = sessionAddressOf(sessions.socketPath);
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
  await sessions.terminals.ensureSession({ sessionName: 'bento_base', workingDirectory: sessions.dir, tabIndex: 1, portOffset: 0, keepOutputOnExit: true });
  return {
    sessions,
    address,
    client: new SessionServiceClient({ address, startService: () => undefined }),
    launch: (name, script, extra = {}) => ({ name, cwd: sessions.dir, env, steps: [{ program: process.execPath, args: ['-e', script] }], keepOutputOnExit: true, ...extra })
  };
}

async function connect(address: SessionAddress, token?: string): Promise<SessionViewer> {
  const viewer = await connectToService(address, token);
  sockets.push(viewer.socket);
  return viewer;
}

type Processes = Awaited<ReturnType<typeof testRunningProcesses.list>>;

async function servicesAt(socketPath: string, processes?: Processes): Promise<Processes> {
  return (processes ?? (await testRunningProcesses.list())).filter((item) => item.args.at(-1) === socketPath && item.args.some((arg) => arg.includes('sessionService')));
}

async function serviceTree(socketPath: string): Promise<{ service: number; hosts: number }> {
  const processes = await testRunningProcesses.list();
  const [service] = await servicesAt(socketPath, processes);
  const parents = await Promise.all(processes.filter((item) => /conhost\.exe$/i.test(item.args[0] ?? '')).map((item) => item.parent()));
  return { service: service?.pid ?? 0, hosts: parents.filter((parent) => parent?.pid === service?.pid).length };
}

describe('serviço de sessões do Windows', { timeout: 60_000 }, () => {
  it('quem se liga no meio da saída vê tudo, uma vez só e na ordem', async () => {
    const { address, client, launch, sessions } = await setup();
    const script = `let n=0;const t=setInterval(()=>{for(let i=0;i<40;i++)console.log('linha '+(n++));if(n>=4000){clearInterval(t);console.log('ACABOU')}},5)`;
    await client.create(launch('bento_a', script));
    await vi.waitFor(async () => expect(await sessions.screen('bento_a')).toContain('linha 200'), WAIT);
    const viewer = await connect(address);
    viewer.send({ op: 'attach', name: 'bento_a', ...SIZE });
    await vi.waitFor(() => expect(viewer.shown()).toContain('ACABOU'), WAIT);

    const terminal = new Terminal({ ...SIZE, scrollback: 5000, allowProposedApi: true });
    await new Promise<void>((done) => terminal.write(viewer.shown(), done));
    const seen = Array.from({ length: terminal.buffer.active.length }, (_, row) => terminal.buffer.active.getLine(row)?.translateToString(true) ?? '');
    expect(seen.filter((line) => line.startsWith('linha '))).toEqual(Array.from({ length: 4000 }, (_, line) => `linha ${line}`));
  });

  it('o que se digita chega ao programa, com acento, e ele vê o tamanho da tela de quem olha', async () => {
    const { address, client, launch } = await setup();
    const script = `process.stdin.on('data',(d)=>{process.stdout._refreshSize();console.log('RECEBI['+d.toString().trim()+'] '+process.stdout.getWindowSize().join('x'))});console.log('pronto');`;
    await client.create(launch('bento_a', script));
    const viewer = await connect(address);
    viewer.send({ op: 'attach', name: 'bento_a', ...SIZE });
    await vi.waitFor(() => expect(viewer.shown()).toContain('pronto'), WAIT);
    viewer.send({ op: 'resize', cols: 77, rows: 21 });
    viewer.send({ op: 'write', data: 'ação ✓\r' });
    await vi.waitFor(() => expect(viewer.shown()).toContain('RECEBI[ação ✓] 77x21'), WAIT);
  });

  it('sessão encerrada: quem olhava é avisado; ligar numa que não existe é erro claro', async () => {
    const { address, client, launch } = await setup();
    await client.create(launch('bento_a', FOREVER));
    const viewer = await connect(address);
    viewer.send({ op: 'attach', name: 'bento_a', ...SIZE });
    await vi.waitFor(() => expect(viewer.messages.length).toBeGreaterThan(0), WAIT);
    await client.kill(['bento_a']);
    await vi.waitFor(() => expect(viewer.messages.at(-1)).toEqual({ exit: 0 }), WAIT);
    const late = await connect(address);
    late.send({ op: 'attach', name: 'bento_a', ...SIZE });
    await vi.waitFor(() => expect(late.messages).toEqual([{ error: 'A sessão não existe mais.' }]), WAIT);
  });

  it('sem o segredo certo, a ligação cai sem dizer nada; e outro programa no mesmo pipe não recebe pedido', async () => {
    const { address, sessions } = await setup();
    const intruder = await connect(address, 'x'.repeat(64));
    intruder.send({ op: 'list' });
    await vi.waitFor(() => expect(intruder.isClosed()).toBe(true), WAIT);
    expect(intruder.messages).toEqual([]);

    const fake = { pipe: `${address.pipe}-falso`, tokenFile: address.tokenFile };
    const heard: string[] = [];
    const server = net.createServer((socket) => {
      socket.on('error', () => undefined);
      socket.on('data', (data) => heard.push(String(data)));
      socket.write(encodeMessage({ version: 1, nonce: 'n', proof: 'p' }));
    });
    await new Promise<void>((done) => server.listen(fake.pipe, done));
    const client = new SessionServiceClient({ address: fake, startService: () => undefined });
    await expect(client.list()).rejects.toThrow('Quem atende não é o serviço');
    server.close();
    expect(heard.join('')).not.toContain('"op"');
    expect(await sessions.terminals.listSessions()).toEqual(['bento_base']);
  });

  it('não atende por rede: só num pipe desta máquina', async () => {
    const server = new SessionServer({ token: 't', openConsole: vi.fn(), processes: { familyOf: vi.fn(), end: vi.fn() }, windowsBuild: 0, finished: vi.fn() });
    await expect(server.listen('7777')).rejects.toThrow('desta máquina');
  });

  it('dois Bentos subindo juntos ficam com um serviço só', async () => {
    const first = await openTestSessions();
    opened.push(first);
    const second = await openTestSessions(first);
    const request = { workingDirectory: first.dir, tabIndex: 1, portOffset: 0, keepOutputOnExit: true };
    await Promise.all([first.terminals.ensureSession({ ...request, sessionName: 'bento_a' }), second.terminals.ensureSession({ ...request, sessionName: 'bento_b' })]);
    expect([[...(await first.terminals.listSessions())].sort(), [...(await second.terminals.listSessions())].sort()]).toEqual([['bento_a', 'bento_b'], ['bento_a', 'bento_b']]);
    // O que perdeu a vez pode ainda estar nascendo: sai sozinho ao ver o outro.
    await vi.waitFor(async () => expect(await servicesAt(first.socketPath)).toHaveLength(1), WAIT);
  });

  it('encerrado o serviço, quem pergunta logo em seguida vê que não há sessão, e abrir outra sobe um novo', async () => {
    const { client, sessions } = await setup();
    await client.stop();
    expect(await client.list()).toEqual([]);
    await sessions.terminals.ensureSession({ sessionName: 'bento_a', workingDirectory: sessions.dir, tabIndex: 1, portOffset: 0, keepOutputOnExit: true });
    expect(await sessions.terminals.listSessions()).toEqual(['bento_a']);
  });

  it('quem olha e não acompanha faz o programa esperar, sem encher a memória nem travar as outras sessões; depois recebe tudo', async () => {
    const { address, client, launch, sessions } = await setup();
    const progress = path.join(sessions.dir, 'andamento');
    const script = `const fs=require('fs');const wait=setInterval(()=>{if(!fs.existsSync(${JSON.stringify(`${progress}.ja`)}))return;clearInterval(wait);for(let n=0;n<60000;n++){process.stdout.write('y'.repeat(98)+n%10+'\\n');if(n%500===0)fs.writeFileSync(${JSON.stringify(progress)},String(n))}console.log('ACABOU')},20)`;
    await client.create(launch('bento_a', script));
    const viewer = await connect(address);
    viewer.send({ op: 'attach', name: 'bento_a', ...SIZE });
    await vi.waitFor(() => expect(viewer.messages.length).toBeGreaterThan(0), WAIT);
    viewer.socket.pause();
    fs.writeFileSync(`${progress}.ja`, '');
    await new Promise((resolve) => setTimeout(resolve, 2500));
    expect(Number(fs.readFileSync(progress, 'utf8') || 0)).toBeLessThan(30_000);
    expect([...(await sessions.terminals.listSessions())].sort()).toEqual(['bento_a', 'bento_base']);
    viewer.socket.resume();
    await vi.waitFor(() => expect(viewer.messages.slice(-5).map((message) => ('data' in message ? message.data : '')).join('')).toContain('ACABOU'), { timeout: 40_000, interval: 200 });
  });

  it('50 programas que saem sozinhos não deixam nenhum console para trás', async () => {
    const { client, launch, sessions } = await setup();
    const cmd = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'cmd.exe');
    await client.create(launch('bento_viva', `console.log('VIVA');${FOREVER}`));
    await Promise.all(Array.from({ length: 50 }, (_, index) => client.create(launch(`bento_${index}`, '', { steps: [{ program: cmd, args: ['/d', '/c', 'exit', '0'] }] }))));
    await vi.waitFor(async () => expect((await client.list()).filter((session) => session.alive).map((session) => session.name)).toEqual(['bento_viva']), WAIT);
    // Só o da sessão viva.
    await vi.waitFor(async () => expect((await serviceTree(sessions.socketPath)).hosts).toBe(1), { timeout: 20_000, interval: 1000 });
    expect(await sessions.screen('bento_viva')).toContain('VIVA');
  });

  it('serviço de outra versão do Bento: é encerrado, o app vê que não há sessão e abre o dele no lugar', async () => {
    const { address, sessions } = await setup();
    await sessions.powerOff();
    const heard: unknown[] = [];
    const old = net.createServer((socket) => {
      let nonce: string | null = null;
      socket.on('error', () => undefined);
      const read = messageReader((message) => {
        if (nonce === null) {
          nonce = (message as { nonce: string }).nonce;
          socket.write(encodeMessage({ version: 0, nonce: 'n', proof: proofOf(fs.readFileSync(address.tokenFile, 'utf8'), 'service', nonce, 'n') }));
        } else if ('op' in (message as object)) {
          heard.push(message);
          old.close();
          socket.end(encodeMessage({ result: null }));
        }
      });
      socket.on('data', (data) => read(String(data)));
    });
    // O serviço de verdade solta o endereço só quando termina de sair.
    await vi.waitFor(() => new Promise<void>((done, failed) => old.once('error', failed).listen(address.pipe, done)), WAIT);
    expect(await Promise.all([sessions.terminals.listSessions(), sessions.terminals.listSessions()])).toEqual([[], []]);
    expect(heard).toEqual([{ op: 'stop' }]);
    await sessions.terminals.ensureSession({ sessionName: 'bento_a', workingDirectory: sessions.dir, tabIndex: 1, portOffset: 0, keepOutputOnExit: true });
    expect(await sessions.terminals.listSessions()).toEqual(['bento_a']);
  });

  it('as sessões sobrevivem ao Bento que as abriu, e o próximo as encontra', async () => {
    const next = await openTestSessions();
    opened.push(next);
    // Um processo à parte faz o papel do app: abre a sessão e sai.
    const app = await bundleForTest('appQueSai', {
      contents: `import { createSessionSystem } from './sessionSystem';
        const [, , socketPath, serviceEntry, cwd] = process.argv;
        const { terminals } = createSessionSystem('win32', { env: process.env, socketPath, serviceEntry });
        void terminals.ensureSession({ sessionName: 'bento_a', workingDirectory: cwd, tabIndex: 1, portOffset: 0, command: { kind: 'program', run: { program: process.execPath, args: ['-e', "console.log('CONTINUA');setInterval(()=>{},1000)"] } } }).then(() => process.exit(0));`,
      resolveDir: path.resolve(__dirname, '../../../bootstrap')
    });
    const { status, pid } = spawnSync(process.execPath, [app, next.socketPath, await sessionServiceEntry(), next.dir], { windowsHide: true, timeout: 30_000 });
    expect([status, isRunning(pid)]).toEqual([0, false]);
    await vi.waitFor(async () => expect(await next.screen('bento_a')).toContain('CONTINUA'), WAIT);
    expect((await next.tabStates.readAll())[0]).toEqual({ session: 'bento_a', alive: true, shellInFront: false });
    expect(next.screens.readSync((names) => names).get('bento_a')).toContain('CONTINUA');
  });
});
