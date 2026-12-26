import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GIT_BINARY } from '@bento/test-support';
import { DockerComposeCliAdapter } from './DockerComposeCliAdapter';
import { WorktreeComposeEnvAdapter } from './WorktreeComposeEnvAdapter';

const hasCompose = (() => {
  try {
    execFileSync('docker', ['compose', 'version', '--short'], { stdio: 'ignore', timeout: 10_000 });
    execFileSync('docker', ['image', 'inspect', 'alpine:3'], { stdio: 'ignore', timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
})();

/** Fixa: com a máquina cheia o compose cai numa API antiga, dá outro número à mesma imagem e recria o container. */
const API = hasCompose ? execFileSync('docker', ['version', '--format', '{{.Client.APIVersion}}'], { encoding: 'utf8', timeout: 10_000 }).trim() : '';

const OFFSET = 20;
const id = `${process.pid}`;
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-compose-'));
const original = path.join(base, `bentocomp${id}`);
const worktree = path.join(base, `bentocomp${id}-wt`);
const project = `bentocomp${id}`;

/** Porta exclusiva (R12): a do original e a da aba (+20) livres agora. */
async function freePort(): Promise<number> {
  const isFree = (port: number) =>
    new Promise<boolean>((resolve) => {
      const server = net.createServer().once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
    });
  for (let port = 47_000 + (process.pid % 400) * 5; port < 49_000; port += 1) {
    if ((await isFree(port)) && (await isFree(port + OFFSET))) {
      return port;
    }
  }
  throw new Error('sem porta livre para o teste');
}

const run = (cwd: string, args: string[], env: Record<string, string> = {}) =>
  execFileSync('docker', args, { cwd, env: { ...process.env, DOCKER_API_VERSION: API, ...env }, encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] });

async function fetchText(port: number): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const text = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) }).then((response) => response.text(), () => '');
    if (text.trim()) {
      return text.trim();
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return '';
}

function compose(port: number): string {
  const serve = `while true; do { printf 'HTTP/1.0 200 OK\\\\r\\\\n\\\\r\\\\n'; cat /app/index.html; } | nc -l -p 3000; done`;
  return [
    'services:',
    '  db:',
    '    image: alpine:3',
    '    command: ["sleep", "600"]',
    '    volumes: ["dados:/data"]',
    '  backend:',
    '    image: alpine:3',
    `    command: ["sh", "-c", "${serve}"]`,
    '    volumes: ["./backend:/app"]',
    `    ports: ["127.0.0.1:${port}:3000"]`,
    '    depends_on: [db]',
    'volumes:',
    '  dados: {}',
    ''
  ].join('\n');
}

/** Compose de verdade numa pasta temporária: duas pastas, um banco só, nenhuma recriação, app de cada uma na sua porta. */
describe.skipIf(!hasCompose)('compose compartilhado entre worktrees (integração real)', () => {
  let port = 0;
  const adapter = new WorktreeComposeEnvAdapter(new DockerComposeCliAdapter(), path.join(base, 'overrides'));

  beforeAll(async () => {
    port = await freePort();
    fs.mkdirSync(path.join(original, 'backend'), { recursive: true });
    fs.writeFileSync(path.join(original, 'docker-compose.yml'), compose(port));
    fs.writeFileSync(path.join(original, 'backend/index.html'), 'ORIGINAL');
    const git = (cwd: string, ...args: string[]) => execFileSync(GIT_BINARY, ['-c', 'user.email=t@t', '-c', 'user.name=t', '-C', cwd, ...args], { stdio: 'ignore' });
    git(original, 'init', '-q');
    git(original, 'add', '-A');
    git(original, 'commit', '-qm', 'init');
    git(original, 'worktree', 'add', '-q', worktree);
    fs.writeFileSync(path.join(worktree, 'backend/index.html'), 'WORKTREE');
    run(original, ['compose', 'up', '-d']);
  }, 180_000);

  afterAll(async () => {
    try {
      run(base, ['compose', '-p', project, 'down', '-v', '--remove-orphans', '--timeout', '1']);
    } finally {
      await fs.promises.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 120_000);

  it('a aba usa o banco da original sem recriar e roda o próprio app na porta da aba', async () => {
    const ids = () => run(original, ['inspect', '-f', '{{.Id}}', `${project}-db-1`, `${project}-backend-1`]);
    const before = ids();
    const result = await adapter.envFor({ tabId: 'aba-2', directory: worktree, tabIndex: 2, portOffset: OFFSET });
    expect(result.environment.COMPOSE_PROJECT_NAME).toBe(project);
    expect(result.notice).toContain(`backend-bento-aba2 na porta ${port + OFFSET}`);
    run(worktree, ['compose', 'up', '-d'], { ...result.environment });
    expect(ids()).toBe(before);
    expect(await fetchText(port)).toBe('ORIGINAL');
    expect(await fetchText(port + OFFSET)).toBe('WORKTREE');
    run(original, ['compose', 'up', '-d']);
    expect(ids()).toBe(before);
  }, 180_000);

  it('chamar o app original pelo nome na worktree falha alto e não pega o código dela', async () => {
    const result = await adapter.envFor({ tabId: 'aba-2', directory: worktree, tabIndex: 2, portOffset: OFFSET });
    expect(() => run(worktree, ['compose', 'up', '-d', 'backend'], { ...result.environment })).toThrow();
    expect(await fetchText(port)).toBe('ORIGINAL');
  }, 120_000);

  it('projeto com name: no compose fica intocado (isolado)', async () => {
    fs.writeFileSync(path.join(worktree, 'docker-compose.yml'), `name: proprio${id}\n${compose(port)}`);
    const result = await adapter.envFor({ tabId: 'aba-2', directory: worktree, tabIndex: 2, portOffset: OFFSET });
    expect(result.environment).toEqual({});
    expect(result.notice).toContain('nome próprio');
    expect(fs.existsSync(path.join(base, 'overrides', 'aba-2.yaml'))).toBe(false);
  }, 60_000);
});
