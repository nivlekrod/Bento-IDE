import fs from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { holdFile, testProcessTrees, windowsOnly } from '@bento/test-support';
import { HeadlessBrowserProcess } from './HeadlessBrowserProcess';

describe('HeadlessBrowserProcess sem o executável', () => {
  it('Chromium apagado do disco (outro projeto atualizou o Playwright): erro claro, sem exceção solta', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-no-chrome-'));
    let exited = 0;
    const browser = new HeadlessBrowserProcess({ processes: testProcessTrees, binary: path.join(root, 'chromium-1255', 'chrome'), port: 0, profileDir: path.join(root, 'perfil') });
    await expect(browser.start(() => (exited += 1))).rejects.toThrow(/Não deu para abrir o Chromium \(.*ENOENT/);
    expect(browser.isRunning()).toBe(false);
    expect(exited).toBe(1);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('porta ocupada por um programa que aceita e não responde: segue adiante, sem esperar para sempre', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-silent-port-'));
    const sockets: net.Socket[] = [];
    const silent = net.createServer((socket) => void sockets.push(socket));
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    const { port } = silent.address() as AddressInfo;
    const browser = new HeadlessBrowserProcess({ processes: testProcessTrees, binary: path.join(root, 'chrome'), port, profileDir: path.join(root, 'perfil') });
    await expect(browser.start(() => undefined)).rejects.toThrow(/ENOENT/);
    sockets.forEach((socket) => socket.destroy());
    silent.close();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }, 8000);
});

windowsOnly('arquivo aberto por outro programa não pode ser apagado').describe('parar com o perfil preso por outro programa', { timeout: 30_000 }, () => {
  it('o navegador conta como parado; o perfil sai na próxima abertura', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-held-profile-'));
    const profileDir = path.join(root, 'perfil');
    fs.mkdirSync(profileDir);
    fs.writeFileSync(path.join(profileDir, 'lockfile'), '');
    const held = await holdFile(path.join(profileDir, 'lockfile'), 20_000);
    const browser = new HeadlessBrowserProcess({ processes: testProcessTrees, binary: path.join(root, 'chrome'), port: 0, profileDir });
    await expect(browser.stop()).resolves.toBeUndefined();
    await held.release();
    await expect(browser.start(() => undefined)).rejects.toThrow(/ENOENT/);
    expect(fs.readdirSync(profileDir)).toEqual([]);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});
