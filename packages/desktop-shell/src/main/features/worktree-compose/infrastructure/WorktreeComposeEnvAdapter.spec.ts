import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { fakeProgram } from '@bento/test-support';
import { DockerComposeCliAdapter, parseComposeConfig, supportsMergeTags } from './DockerComposeCliAdapter';
import { WorktreeComposeEnvAdapter } from './WorktreeComposeEnvAdapter';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-compose-unit-'));
afterAll(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/**
 * Docker falso; `log` guarda os argumentos e o COMPOSE_* recebidos, só
 * onde o teste lê: o adapter roda três em paralelo e, se um falha, os outros ainda gravariam na pasta
 * enquanto ela é apagada.
 */
function fakeDocker(name: string, script: string, log?: string): string {
  const composeEnv = "Object.entries(process.env).filter(([key]) => key.startsWith('COMPOSE_')).map((pair) => pair.join('=')).join(' ')";
  const record = log ? `fs.appendFileSync(${JSON.stringify(log)}, args.join(' ') + ' | ' + ${composeEnv});\n` : '';
  return fakeProgram(path.join(dir, name), record + script);
}

const FAILS = (...lines: string[]) => `fs.writeSync(2, ${JSON.stringify(lines.join('\n'))}); process.exit(1);`;
/** Compose que responde a versão e o nome do projeto (`name` é uma expressão). */
const ANSWERS = (name: string) => `print(args[1] === 'version' ? '5.8.1' : JSON.stringify({ name: ${name}, services: {} }));`;

/** Original com `.git` e uma worktree de verdade só no formato (`.git` arquivo apontando para a original). */
function layout(name: string, files: Record<string, string> = {}): { original: string; worktree: string } {
  const original = path.join(dir, name, 'orig');
  const worktree = path.join(dir, name, 'wt');
  fs.mkdirSync(path.join(original, '.git/worktrees/wt'), { recursive: true });
  fs.mkdirSync(worktree, { recursive: true });
  fs.writeFileSync(path.join(worktree, '.git'), `gitdir: ${original}/.git/worktrees/wt\n`);
  for (const target of [original, worktree]) {
    fs.writeFileSync(path.join(target, 'compose.yaml'), 'services: {}\n');
  }
  for (const [file, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(worktree, file), content);
  }
  return { original, worktree };
}

describe('DockerComposeCliAdapter', () => {
  it('lê app (bind com escrita da pasta), portas e dependências do compose config', () => {
    const json = JSON.stringify({
      name: 'loja',
      services: {
        backend: {
          volumes: [{ type: 'bind', source: '/w/loja/backend' }, { type: 'bind', source: '/w/loja/init.sql', read_only: true }],
          ports: [{ target: 3000, published: '3333', protocol: 'tcp' }],
          depends_on: { db: { condition: 'service_healthy' } }
        },
        db: { volumes: [{ type: 'volume', source: 'dados' }, { type: 'bind', source: '/etc/hosts' }], container_name: 'loja-db' }
      }
    });
    expect(parseComposeConfig(json, '/w/loja')).toEqual({
      name: 'loja',
      services: [
        { name: 'backend', codeMount: true, dependsOn: [{ service: 'db', condition: 'service_healthy' }], ports: [{ target: 3000, published: '3333', protocol: 'tcp', hostIp: null }], containerName: null },
        { name: 'db', codeMount: false, dependsOn: [], ports: [], containerName: 'loja-db' }
      ]
    });
  });

  it('versão do compose com !override só a partir da 2.24', () => {
    expect([null, '2.20.2', 'v2.24.0', '2.29.1-desktop.1', '5.8.1'].map(supportsMergeTags)).toEqual([false, false, true, true, true]);
  });

  it('não herda COMPOSE_* do Bento e erro do compose vira mensagem curta', async () => {
    const fake = fakeDocker('docker-erro', FAILS('linha 1', 'yaml: line 3: bad'), path.join(dir, 'erro.log'));
    process.env.COMPOSE_PROJECT_NAME = 'vazou';
    try {
      await expect(new DockerComposeCliAdapter(fake).config(dir, { COMPOSE_FILE: '/x.yaml' })).rejects.toThrow('docker compose: yaml: line 3: bad');
    } finally {
      delete process.env.COMPOSE_PROJECT_NAME;
    }
    expect(fs.readFileSync(path.join(dir, 'erro.log'), 'utf8').trim()).toBe('compose config --format json | COMPOSE_FILE=/x.yaml');
  });
});

describe('WorktreeComposeEnvAdapter (casos que ficam isolados)', () => {
  const okDocker = fakeDocker('docker-ok', ANSWERS("'wt'"));
  const adapter = (binary = okDocker) => new WorktreeComposeEnvAdapter(new DockerComposeCliAdapter(binary), path.join(dir, 'overrides'));

  it('pasta que não é worktree ou sem compose: nada muda e nada a avisar', async () => {
    const plain = path.join(dir, 'plain');
    fs.mkdirSync(plain, { recursive: true });
    expect(await adapter().envFor({ tabId: 't', directory: plain, tabIndex: 2, portOffset: 20 })).toEqual({ environment: {}, notice: '' });
  });

  it('compose.override ou COMPOSE_FILE no .env: isolado, com o motivo', async () => {
    const withOverride = layout('override', { 'compose.override.yaml': 'services: {}\n' });
    const withEnv = layout('env', { '.env': 'DB=1\nCOMPOSE_FILE=a.yml:b.yml\n' });
    const first = await adapter().envFor({ tabId: 't', directory: withOverride.worktree, tabIndex: 2, portOffset: 20 });
    const second = await adapter().envFor({ tabId: 't', directory: withEnv.worktree, tabIndex: 2, portOffset: 20 });
    expect([first, second].map((result) => [result.environment, result.notice])).toEqual([
      [{}, 'Containers isolados nesta aba: o projeto tem compose.override, que o Bento não junta.'],
      [{}, 'Containers isolados nesta aba: o .env do projeto já escolhe os arquivos do compose.']
    ]);
  });

  it('só infra: o nome da original; compose que falha: isolado com o erro (R55)', async () => {
    const { worktree } = layout('infra');
    const shared = await adapter(fakeDocker('docker-infra', ANSWERS("process.cwd().endsWith('orig') ? 'orig' : 'wt'"))).envFor({
      tabId: 't',
      directory: worktree,
      tabIndex: 2,
      portOffset: 20
    });
    expect(shared).toEqual({ environment: { COMPOSE_PROJECT_NAME: 'orig' }, notice: 'Containers: infra compartilhada com o projeto "orig".' });
    const broken = await adapter(fakeDocker('docker-quebrado', FAILS('no such file'))).envFor({ tabId: 't', directory: worktree, tabIndex: 2, portOffset: 20 });
    expect(broken).toEqual({ environment: {}, notice: 'Containers isolados nesta aba: docker compose: no such file.' });
  });
});
