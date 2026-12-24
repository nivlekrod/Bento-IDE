import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPackagedApp, resolveNodeRuntime, toUnpackedPath } from './nodeRuntime';

const nodeOnly = { env: {}, versions: { node: '22.0.0' }, execPath: '/usr/bin/node' } as never;
const electronDev = { env: {}, versions: { electron: '35.0.0' }, execPath: '/e/electron', defaultApp: true } as never;
const packaged = { env: {}, versions: { electron: '35.0.0' }, execPath: '/tmp/.mount_x/bento-ide' } as never;

describe('nodeRuntime', () => {
  it('em dev (Node puro ou electron .) usa o node do PATH', () => {
    expect(isPackagedApp(nodeOnly)).toBe(false);
    expect(isPackagedApp(electronDev)).toBe(false);
    expect(resolveNodeRuntime(nodeOnly)).toEqual({ command: 'node', env: {} });
    expect(resolveNodeRuntime(electronDev)).toEqual({ command: 'node', env: {} });
  });

  it('no executável roda o próprio Electron como Node', () => {
    expect(isPackagedApp(packaged)).toBe(true);
    expect(resolveNodeRuntime(packaged)).toEqual({
      command: '/tmp/.mount_x/bento-ide',
      env: { ELECTRON_RUN_AS_NODE: '1' }
    });
  });

  it('BENTO_NODE_BINARY sobrescreve', () => {
    const proc = { env: { BENTO_NODE_BINARY: ' /opt/node ' }, versions: { electron: '35' }, execPath: '/x' } as never;
    expect(resolveNodeRuntime(proc)).toEqual({ command: '/opt/node', env: {} });
  });

  it('troca app.asar por app.asar.unpacked e deixa outros caminhos iguais', () => {
    expect(toUnpackedPath(path.normalize('/r/app.asar/node_modules/@playwright/mcp/cli.js'))).toBe(
      path.normalize('/r/app.asar.unpacked/node_modules/@playwright/mcp/cli.js')
    );
    expect(toUnpackedPath('/repo/node_modules/@playwright/mcp/cli.js')).toBe('/repo/node_modules/@playwright/mcp/cli.js');
  });
});
