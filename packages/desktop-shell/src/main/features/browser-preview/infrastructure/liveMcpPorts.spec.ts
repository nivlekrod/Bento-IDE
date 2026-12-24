import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { testProcessTrees, testRunningProcesses } from '@bento/test-support';
import { cdpPortOfMcpArgs, findBackgroundBrowserMcpPorts, findLiveMcpPorts, findTabsWithStaleBrowserMcp, isBackgroundClaudeArgs, mcpConfigNameOfArgs } from './liveMcpPorts';

describe('portas dos MCPs bento-browser vivos', () => {
  it('reconhece os processos do daemon de sessões em segundo plano do Claude', () => {
    expect(isBackgroundClaudeArgs(['/home/u/.local/bin/claude', 'bg-spare', '--bg-spare', '/tmp/cc-daemon-1000/x.sock'])).toBe(true);
    expect(isBackgroundClaudeArgs(['/home/u/.local/bin/claude', 'bg-pty-host'])).toBe(true);
    expect(isBackgroundClaudeArgs(['/home/u/.local/bin/claude', 'daemon', 'run'])).toBe(true);
    expect(isBackgroundClaudeArgs(['/home/u/.local/bin/claude', '--mcp-config', '/x/aba.json'])).toBe(false);
  });

  it('lê a porta do --cdp-endpoint só do MCP do Playwright, e só em 127.0.0.1', () => {
    expect(cdpPortOfMcpArgs(['node', '/x/@playwright/mcp/cli.js', '--cdp-endpoint', 'http://127.0.0.1:39321'])).toBe(39321);
    expect(cdpPortOfMcpArgs(['node.exe', 'C:\\Bento\\node_modules\\@playwright\\mcp\\cli.js', '--cdp-endpoint', 'http://127.0.0.1:39322'])).toBe(39322);
    expect(cdpPortOfMcpArgs(['node', 'outro.js', '--cdp-endpoint', 'http://127.0.0.1:39321'])).toBeNull();
    expect(cdpPortOfMcpArgs(['node', '/x/@playwright/mcp/cli.js', '--cdp-endpoint', 'http://10.0.0.1:39321'])).toBeNull();
    expect(cdpPortOfMcpArgs(['node', '/x/@playwright/mcp/cli.js'])).toBeNull();
    // Executável: o AppImage roda o lançador estável da pasta de config.
    expect(cdpPortOfMcpArgs(['/tmp/.mount_x/bento-ide', '/h/.config/bento/mcp/bento-browser-mcp.cjs', '--cdp-endpoint', 'http://127.0.0.1:39360'])).toBe(39360);
  });

  it('a aba vem do arquivo --mcp-config do Claude pai', () => {
    expect(mcpConfigNameOfArgs(['claude', '--mcp-config', '/c/bento/mcp/abc-1.json', '--x'])).toBe('abc-1');
    expect(mcpConfigNameOfArgs(['claude', '--mcp-config'])).toBeNull();
    expect(mcpConfigNameOfArgs(['claude'])).toBeNull();
  });

  describe('processos de verdade', () => {
    const opened: ChildProcess[] = [];
    const dirs: string[] = [];
    afterEach(async () => {
      opened.splice(0).forEach((claude) => claude.pid && testProcessTrees.kill(claude.pid));
      await Promise.all(dirs.splice(0).map((dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
    });

    /** Pai com `--mcp-config` (faz o papel do Claude) que abre o MCP com estes argumentos e segue vivo. */
    function openClaude(tab: string, mcp: ReadonlyArray<string>): void {
      const code = `require('node:child_process').spawn(process.execPath, ${JSON.stringify(mcp)}, { stdio: 'ignore' }); setInterval(() => 0, 1000);`;
      opened.push(spawn(process.execPath, ['-e', code, 'claude-falso', '--mcp-config', path.join(os.tmpdir(), 'bento spec', `${tab}.json`)], { ...testProcessTrees.spawnOptions, stdio: 'ignore' }));
    }

    it('acha a porta que o MCP filho do Claude da aba está chamando', async () => {
      openClaude('aba-viva', ['-e', 'setInterval(() => 0, 1000)', '/fake/@playwright/mcp/cli.js', '--cdp-endpoint', 'http://127.0.0.1:41999']);
      await expect.poll(async () => (await findLiveMcpPorts(testRunningProcesses)).get('aba-viva'), { timeout: 15_000 }).toEqual([41999]);
      expect((await findTabsWithStaleBrowserMcp(testRunningProcesses)).has('aba-viva')).toBe(false);
      expect(await findBackgroundBrowserMcpPorts(testRunningProcesses)).not.toContain(41999);
    }, 20_000);

    it('marca a aba cujo MCP roda de arquivos que sumiram (AppImage antigo desmontado)', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-stale-'));
      dirs.push(dir);
      const cli = path.join(dir, '@playwright', 'mcp', 'cli.js');
      fs.mkdirSync(path.dirname(cli), { recursive: true });
      fs.writeFileSync(cli, 'setInterval(() => 0, 1000);');
      openClaude('aba-velha', [cli, '--cdp-endpoint', 'http://127.0.0.1:41998']);
      await expect.poll(async () => (await findLiveMcpPorts(testRunningProcesses)).has('aba-velha'), { timeout: 15_000 }).toBe(true);
      expect((await findTabsWithStaleBrowserMcp(testRunningProcesses)).has('aba-velha')).toBe(false);
      await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      expect((await findTabsWithStaleBrowserMcp(testRunningProcesses)).has('aba-velha')).toBe(true);
    }, 20_000);
  });
});
