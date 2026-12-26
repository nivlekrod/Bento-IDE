import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { holdFile, windowsOnly } from '@bento/test-support';
import { createOutlivingLaunch } from './outlivingLaunch';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento cópia-'));
const children: ChildProcess[] = [];

afterEach(async () => {
  await Promise.all(children.splice(0).map((child) => new Promise((done) => (child.kill() ? child.once('exit', done) : done(null)))));
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

/** Um Bento instalado de mentira: o "executável" é o Node, e o que roda fora do app está fora do `app.asar`. */
function install(version: string, folder = 'instalação'): { readonly execPath: string; readonly script: string } {
  const app = path.join(root, folder);
  const write = (file: string, content: string): void => {
    fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    fs.writeFileSync(path.join(app, file), content);
  };
  for (const file of ['ffmpeg.dll', 'icudtl.dat', 'snapshot_blob.bin', 'v8_context_snapshot.bin']) {
    write(file, file);
  }
  write('resources/app.asar/package.json', JSON.stringify({ version }));
  write('resources/app.asar.unpacked/out/main/servico.js', "require('node:fs').writeFileSync(process.argv[2], require('../../node_modules/peca')); setInterval(() => {}, 1000);");
  write('resources/app.asar.unpacked/node_modules/peca/index.js', `module.exports = 'peça ${version}';`);
  const execPath = path.join(app, 'bento-ide.exe');
  if (!fs.existsSync(execPath)) {
    fs.copyFileSync(process.execPath, execPath);
  }
  return { execPath, script: path.join(app, 'resources/app.asar/out/main/servico.js') };
}

const env = { LOCALAPPDATA: path.join(root, 'Local') };
const runtimes = path.join(env.LOCALAPPDATA, 'bento', 'runtime');
const launchOf = (execPath: string) => createOutlivingLaunch('win32', env, { env: {}, execPath, versions: { ...process.versions, electron: '35' } });

it('fora do pacote do Windows (dev, AppImage) o programa roda de onde está', async () => {
  const dev = createOutlivingLaunch('win32', env, { env: {}, execPath: '/x/electron', defaultApp: true, versions: { ...process.versions, electron: '35' } });
  const appImage = createOutlivingLaunch('linux', env, { env: {}, execPath: '/tmp/.mount_x/bento-ide', versions: { ...process.versions, electron: '35' } });
  const file = path.join(path.sep, 'm', 'app.asar', 'a.js');
  expect(await dev(file)).toEqual({ command: 'node', env: {}, file: path.join(path.sep, 'm', 'app.asar.unpacked', 'a.js') });
  expect(await appImage(file)).toMatchObject({ command: '/tmp/.mount_x/bento-ide', env: { ELECTRON_RUN_AS_NODE: '1' } });
  expect(fs.existsSync(runtimes)).toBe(false);
});

windowsOnly('o instalador do Windows encerra o que roda da pasta do Bento').describe('cópia que sobrevive ao Bento', () => {
  async function open(execPath: string, script: string): Promise<string> {
    const { command, env: extra, file } = await launchOf(execPath)(script);
    const said = path.join(root, `${path.basename(path.dirname(command))}.txt`);
    children.push(spawn(command, [file, said], { env: { ...process.env, ...extra }, windowsHide: true, stdio: 'ignore' }));
    await vi.waitFor(() => expect(fs.readFileSync(said, 'utf8')).not.toBe(''), { timeout: 15_000 });
    return `${command} ${fs.readFileSync(said, 'utf8')}`;
  }

  it('o programa roda da cópia, e a pasta do Bento pode sumir com ele aberto', async () => {
    const { execPath, script } = install('1.0.0');
    expect(await open(execPath, script)).toBe(`${path.join(runtimes, '1.0.0', 'bento-node.exe')} peça 1.0.0`);
    await fs.promises.rm(path.dirname(execPath), { recursive: true, maxRetries: 10, retryDelay: 100 });
    expect(children[0]?.exitCode).toBeNull();
  });

  it('versão nova ganha a cópia dela: a antiga em uso fica inteira, a sem uso e o resto de uma cópia interrompida saem', async () => {
    const old = install('1.0.0');
    await open(old.execPath, old.script);
    fs.mkdirSync(path.join(runtimes, '0.9.0'));
    fs.writeFileSync(path.join(runtimes, '0.9.0', 'bento-node.exe'), '');
    fs.mkdirSync(path.join(runtimes, '1.1.0.4242', 'app'), { recursive: true });
    const { execPath, script } = install('1.1.0', 'nova');
    expect(await open(execPath, script)).toContain('peça 1.1.0');
    await vi.waitFor(() => expect(fs.readdirSync(runtimes)).toEqual(['1.0.0', '1.1.0']));
    expect(fs.existsSync(path.join(runtimes, '1.0.0', 'app/node_modules/peca/index.js'))).toBe(true);
  });

  it('antivírus lendo a cópia recém-feita: espera ele soltar em vez de rodar da pasta que o instalador encerra', async () => {
    const { execPath, script } = install('1.0.0');
    const read = path.join(runtimes, `1.0.0.${process.pid}`, 'lido-agora.dll');
    fs.mkdirSync(path.dirname(read), { recursive: true });
    fs.writeFileSync(read, 'x');
    await holdFile(read, 1500);
    expect((await launchOf(execPath)(script)).command).toBe(path.join(runtimes, '1.0.0', 'bento-node.exe'));
  });

  it('dois pedidos juntos fazem uma cópia só; sem conseguir copiar, roda de onde está', async () => {
    const { execPath, script } = install('1.0.0');
    const launch = launchOf(execPath);
    const [first, second] = await Promise.all([launch(script), launch(script)]);
    expect(first).toEqual(second);
    expect(fs.readdirSync(runtimes)).toEqual(['1.0.0']);
    const broken = install('2.0.0', 'quebrada');
    fs.unlinkSync(path.join(path.dirname(broken.execPath), 'icudtl.dat'));
    // A falha chega com o resto ainda por copiar: apagar antes de tudo parar faria a pasta nascer de novo.
    const copyTree = fs.promises.cp;
    const late = vi.spyOn(fs.promises, 'cp').mockImplementationOnce(async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      await copyTree(...args);
    });
    expect((await launchOf(broken.execPath)(broken.script)).command).toBe(broken.execPath);
    await late.mock.results[0]?.value;
    late.mockRestore();
    expect(fs.readdirSync(runtimes)).toEqual(['1.0.0']);
  });
});
