import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { windowsPending } from '@bento/test-support';
import { cdpPortOfMcpArgs, findLiveMcpPorts, findTabsWithStaleBrowserMcp, isBackgroundClaudeArgs, mcpConfigNameOfArgs } from './liveMcpPorts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('portas dos MCPs bento-browser vivos', () => {
  it('reconhece os processos do daemon de sessões em segundo plano do Claude', () => {
    expect(isBackgroundClaudeArgs(['/home/u/.local/bin/claude', 'bg-spare', '--bg-spare', '/tmp/cc-daemon-1000/x.sock'])).toBe(true);
    expect(isBackgroundClaudeArgs(['/home/u/.local/bin/claude', 'bg-pty-host'])).toBe(true);
    expect(isBackgroundClaudeArgs(['/home/u/.local/bin/claude', 'daemon', 'run'])).toBe(true);
    expect(isBackgroundClaudeArgs(['/home/u/.local/bin/claude', '--mcp-config', '/x/aba.json'])).toBe(false);
  });

  it('lê a porta do --cdp-endpoint só do MCP do Playwright, e só em 127.0.0.1', () => {
    expect(cdpPortOfMcpArgs(['node', '/x/@playwright/mcp/cli.js', '--cdp-endpoint', 'http://127.0.0.1:39321'])).toBe(39321);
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

  windowsPending('M3', 'ler a linha de comando dos processos').describe('processos de verdade (/proc)', () => {
    let tree: ChildProcess | null = null;
    afterAll(() => {
      if (tree?.pid) {
        process.kill(-tree.pid, 'SIGKILL');
      }
    });

    it('acha a porta que o MCP filho do Claude da aba está chamando', async () => {
      // Pai com `--mcp-config` (faz o papel do Claude) e filho com os argumentos do MCP; `; :` mantém o pai vivo.
      const child = "node -e 'setTimeout(() => {}, 20000)' /fake/@playwright/mcp/cli.js --cdp-endpoint http://127.0.0.1:41999; :";
      tree = spawn('bash', ['-c', child, 'claude-falso', '--mcp-config', '/tmp/bento-spec/aba-viva.json'], {
        detached: true,
        stdio: 'ignore'
      });
      let ports: number[] | undefined;
      for (let attempt = 0; attempt < 40 && !ports; attempt += 1) {
        await sleep(50);
        ports = (await findLiveMcpPorts()).get('aba-viva');
      }
      expect(ports).toEqual([41999]);
      expect((await findTabsWithStaleBrowserMcp()).has('aba-viva')).toBe(false);
    });

    it('marca a aba cujo MCP roda de arquivos que sumiram (AppImage antigo desmontado)', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-stale-'));
      const cli = path.join(dir, '@playwright', 'mcp', 'cli.js');
      fs.mkdirSync(path.dirname(cli), { recursive: true });
      fs.writeFileSync(cli, 'setTimeout(() => {}, 20000);');
      const old = spawn('bash', ['-c', `node ${cli} --cdp-endpoint http://127.0.0.1:41998; :`, 'claude-falso', '--mcp-config', '/tmp/bento-spec/aba-velha.json'], {
        detached: true,
        stdio: 'ignore'
      });
      try {
        let live = false;
        for (let attempt = 0; attempt < 40 && !live; attempt += 1) {
          await sleep(50);
          live = (await findLiveMcpPorts()).has('aba-velha');
        }
        expect((await findTabsWithStaleBrowserMcp()).has('aba-velha')).toBe(false);
        await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        expect((await findTabsWithStaleBrowserMcp()).has('aba-velha')).toBe(true);
      } finally {
        process.kill(-(old.pid ?? 0), 'SIGKILL');
        await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    });
  });
});
