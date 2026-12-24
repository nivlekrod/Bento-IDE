import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { linuxOnly } from '@bento/test-support';
import { launcherSource, resolveBrowserMcpLaunch } from './browserMcpLaunch';

const NODE = { command: '/m/bento-ide', env: { ELECTRON_RUN_AS_NODE: '1' } };
const CLI = '/tmp/.mount_Bento-abc/resources/app.asar.unpacked/node_modules/@playwright/mcp/cli.js';

describe('comando do MCP do navegador', () => {
  linuxOnly('montagem do AppImage em /tmp').it('no AppImage chama o arquivo fixo do AppImage com o lançador estável, não a montagem em /tmp', () => {
    const launch = resolveBrowserMcpLaunch({
      env: { APPIMAGE: '/home/u/Applications/Bento-IDE.AppImage', APPDIR: '/tmp/.mount_Bento-abc' },
      cliPath: CLI,
      configDirectory: '/home/u/.config/bento/mcp',
      node: NODE
    });
    expect(launch.command).toBe('/home/u/Applications/Bento-IDE.AppImage');
    expect(launch.args).toEqual(['/home/u/.config/bento/mcp/bento-browser-mcp.cjs']);
    expect(launch.env).toEqual({ ELECTRON_RUN_AS_NODE: '1' });
    expect(launch.launcher).toContain('"resources/app.asar.unpacked/node_modules/@playwright/mcp/cli.js"');
    expect(JSON.stringify(launch.args)).not.toContain('.mount_');
  });

  it('fora do AppImage (dev) roda o cli.js direto, como antes', () => {
    const launch = resolveBrowserMcpLaunch({ env: {}, cliPath: '/repo/node_modules/@playwright/mcp/cli.js', configDirectory: '/c', node: { command: 'node', env: {} } });
    expect(launch).toEqual({ command: 'node', args: ['/repo/node_modules/@playwright/mcp/cli.js'], env: {}, launcher: null });
  });

  it('cli.js fora do APPDIR não usa o lançador (caminho não daria para achar depois)', () => {
    const launch = resolveBrowserMcpLaunch({
      env: { APPIMAGE: '/a/Bento.AppImage', APPDIR: '/tmp/.mount_x' },
      cliPath: '/outro/cli.js',
      configDirectory: '/c',
      node: NODE
    });
    expect(launch.launcher).toBeNull();
    expect(launch.command).toBe('/m/bento-ide');
  });

  it('o lançador roda o cli.js da montagem nova com os argumentos do MCP', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-launcher-'));
    try {
      const appDir = path.join(root, 'mount');
      const cli = path.join(appDir, 'resources/mcp/cli.js');
      fs.mkdirSync(path.dirname(cli), { recursive: true });
      fs.writeFileSync(cli, 'process.stdout.write(JSON.stringify(process.argv.slice(1)));');
      const launcher = path.join(root, 'bento-browser-mcp.cjs');
      fs.writeFileSync(launcher, launcherSource('resources/mcp/cli.js'));
      const out = execFileSync(process.execPath, [launcher, '--cdp-endpoint', 'http://127.0.0.1:41998'], {
        env: { ...process.env, APPDIR: appDir },
        encoding: 'utf8'
      });
      expect(JSON.parse(out)).toEqual([cli, '--cdp-endpoint', 'http://127.0.0.1:41998']);
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
