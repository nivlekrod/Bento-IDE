import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { fakeProgram } from '@bento/test-support';
import { DockerCliResourcesAdapter, dockerErrorMessage, isAllowedDockerCommand } from './DockerCliResourcesAdapter';
import { parseSystemDf } from './dockerDiskUsage';
import { normalizeImageReference, parseDockerSize, parseImages, parseInspect, parseStats } from './dockerParsers';

// Amostras reais (Docker 29), com caminhos trocados por genéricos.
const INSPECT = JSON.stringify([
  {
    Id: 'f21923c93deab9c7cb4ff11f104ed6746ed2b8424be0a95ea67990da59394cad',
    Name: '/tech-labs-devtools-saml-idp-1',
    Image: 'sha256:3c08978fbf05aaaa',
    RestartCount: 2,
    Config: {
      Image: 'kristophjunge/test-saml-idp:1.15',
      Labels: {
        'com.docker.compose.project': 'tech-labs-devtools',
        'com.docker.compose.service': 'saml-idp',
        'com.docker.compose.project.working_dir': '/home/dev/techlabs/backend',
        'com.docker.compose.project.config_files': '/home/dev/techlabs/backend/a.yml,/tmp/b.yml'
      }
    },
    State: { Status: 'running', StartedAt: '2026-12-14T18:37:00.898223982Z', Health: { Status: 'healthy' } },
    NetworkSettings: {
      Ports: { '80/tcp': null, '8080/tcp': [{ HostIp: '0.0.0.0', HostPort: '8080' }, { HostIp: '::', HostPort: '8080' }] }
    },
    Mounts: [
      { Type: 'bind', Source: '/home/dev/techlabs/backend', RW: true },
      { Type: 'bind', Source: '/home/dev/techlabs/init.sql', RW: false },
      { Type: 'volume', Name: 'tech-labs_beat' }
    ]
  },
  {
    Id: '6ff5f0c90124aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    Name: '/solto',
    Config: { Image: 'alpine', Labels: null },
    State: { Status: 'exited', StartedAt: '2026-12-14T18:35:52Z' },
    NetworkSettings: { Ports: {} },
    Mounts: []
  }
]);
const STATS =
  '{"BlockIO":"8.5MB / 18.2MB","CPUPerc":"0.15%","Container":"f21923c93dea","ID":"f21923c93dea","MemPerc":"0.02%","MemUsage":"3.863MiB / 15.34GiB","Name":"tech-labs-devtools-saml-idp-1","NetIO":"37.9kB / 18.8kB","PIDs":"7"}\n';
const SYSTEM_DF = JSON.stringify({
  Images: [],
  Containers: [{ Names: 'solto', Size: '12kB' }],
  Volumes: [
    {
      Driver: 'local',
      Labels: 'com.docker.compose.config-hash=a6ff,com.docker.compose.project=flake-ia-infra,com.docker.compose.version=5.7.0,com.docker.compose.volume=postgres_data',
      Links: '1',
      Name: 'flake-ia-infra_postgres_data',
      Size: '135.3MB'
    },
    { Driver: 'local', Labels: 'com.docker.volume.anonymous=', Links: '0', Name: '00c7b786', Size: '0B' }
  ],
  BuildCache: [
    { InUse: 'false', Size: '2GB' },
    { InUse: 'true', Size: '1GB' }
  ]
});
const IMAGES =
  '{"Containers":"3","ID":"3c08978fbf05","Repository":"tech-labs-backend","Size":"285MB","Tag":"dev"}\n' +
  '{"Containers":"0","ID":"593f28b01623","Repository":"alpine","Size":"9.74MB","Tag":"latest"}\n';

describe('parsers do Docker', () => {
  it('lê tamanhos em SI e binário', () => {
    expect(parseDockerSize('135.3MB')).toBe(135_300_000);
    expect(parseDockerSize('3.863MiB')).toBe(Math.round(3.863 * 1024 ** 2));
    expect(parseDockerSize('0B')).toBe(0);
    expect(parseDockerSize('N/A')).toBeNull();
  });

  it('inspect + stats: compose, portas publicadas sem repetir IPv4/IPv6, volumes, saúde e uso', () => {
    const [idp, solto] = parseInspect(INSPECT, parseStats(STATS));
    expect(idp).toEqual({
      name: 'tech-labs-devtools-saml-idp-1',
      image: 'kristophjunge/test-saml-idp:1.15',
      state: 'running',
      health: 'healthy',
      startedAt: '2026-12-14T18:37:00.898223982Z',
      restartCount: 2,
      ports: ['80/tcp', '8080→8080/tcp'],
      composeProject: 'tech-labs-devtools',
      service: 'saml-idp',
      workingDir: '/home/dev/techlabs/backend',
      volumes: ['tech-labs_beat'],
      bindSources: ['/home/dev/techlabs/backend'],
      imageId: 'sha256:3c08978fbf05aaaa',
      cpuPercent: 0.15,
      memoryBytes: Math.round(3.863 * 1024 ** 2)
    });
    expect(solto).toMatchObject({ image: 'alpine:latest', state: 'exited', startedAt: null, workingDir: null, cpuPercent: null });
  });

  it('volumes do system df (projeto, tamanho, em uso) e imagens', () => {
    const usage = parseSystemDf(SYSTEM_DF);
    expect(usage.volumes).toEqual([
      { name: 'flake-ia-infra_postgres_data', composeProject: 'flake-ia-infra', composeVolume: 'postgres_data', sizeBytes: 135_300_000, inUse: true },
      { name: '00c7b786', composeProject: null, composeVolume: null, sizeBytes: 0, inUse: false }
    ]);
    expect(usage.containerSizes.get('solto')).toBe(12_000);
    expect(usage.buildCacheBytes).toBe(2_000_000_000);
    expect(parseSystemDf(JSON.stringify({ Volumes: null })).buildCacheBytes).toBeNull();
    expect(parseImages(IMAGES)).toEqual([
      { reference: 'tech-labs-backend:dev', sizeBytes: 285_000_000, id: '3c08978fbf05' },
      { reference: 'alpine:latest', sizeBytes: 9_740_000, id: '593f28b01623' }
    ]);
    expect(normalizeImageReference('ghcr.io/org/app')).toBe('ghcr.io/org/app:latest');
    expect(normalizeImageReference('localhost:5000/app:1')).toBe('localhost:5000/app:1');
  });
});

describe('DockerCliResourcesAdapter', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-docker-'));
  afterAll(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  const recordTo = (log: string) => `fs.appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n');`;

  it('só aceita a lista fechada de subcomandos', () => {
    for (const args of [['stats', '--no-stream', '--format', 'x'], ['volume', 'ls'], ['events'], ['start', 'db'], ['stop', 'db'], ['volume', 'rm', 'x']]) {
      expect(isAllowedDockerCommand(args)).toBe(true);
    }
    for (const args of [['stats'], ['rm', 'x'], ['kill', 'x'], ['exec', 'x'], ['run', 'x'], ['system', 'prune'], ['compose', 'down'], ['image', 'prune'], ['container', 'prune'], ['volume', 'prune']]) {
      expect(isAllowedDockerCommand(args)).toBe(false);
    }
  });

  it('ações chamam start, stop e volume rm com o nome; nome que vira opção é recusado', async () => {
    const log = path.join(dir, 'actions.log');
    const fake = fakeProgram(path.join(dir, 'docker-actions'), recordTo(log));
    const adapter = new DockerCliResourcesAdapter(fake);
    await adapter.stop('db');
    await adapter.start('db');
    await adapter.removeVolume('dados_1');
    await expect(adapter.stop('--all')).rejects.toThrow('Nome inválido');
    await expect(adapter.removeVolume('a b')).rejects.toThrow('Nome inválido');
    expect(fs.readFileSync(log, 'utf8').trim().split('\n')).toEqual(['stop db', 'start db', 'volume rm dados_1']);
  });

  it('limpeza: container rm e image rm sem -f, builder prune; referência que vira opção é recusada', async () => {
    const log = path.join(dir, 'cleanup.log');
    const fake = fakeProgram(path.join(dir, 'docker-cleanup'), recordTo(log));
    const adapter = new DockerCliResourcesAdapter(fake);
    await adapter.removeStoppedContainer('velho-db');
    await adapter.removeUnusedImage('ghcr.io/org/app:1');
    await adapter.removeUnusedImage('593f28b01623');
    await adapter.pruneBuildCache();
    await expect(adapter.removeUnusedImage('-f')).rejects.toThrow('Nome inválido');
    await expect(adapter.removeStoppedContainer('--force')).rejects.toThrow('Nome inválido');
    expect(fs.readFileSync(log, 'utf8').trim().split('\n')).toEqual([
      'container rm velho-db',
      'image rm ghcr.io/org/app:1',
      'image rm 593f28b01623',
      'builder prune --all --force'
    ]);
    expect(dockerErrorMessage({ stderr: 'Error response from daemon: cannot remove container "/x": container is running: stop the container before removing' })).toBe(
      'O container está ligado; desligue antes de apagar.'
    );
  });

  it('erro do Docker vira mensagem curta; volume preso a container desligado explica o motivo', async () => {
    const fake = fakeProgram(path.join(dir, 'docker-erro'), "fs.writeSync(2, 'Error response from daemon: remove dados: volume is in use - [abc]\\n'); process.exit(1);");
    await expect(new DockerCliResourcesAdapter(fake).removeVolume('dados')).rejects.toThrow('preso a um container desligado');
    expect(dockerErrorMessage({ stderr: 'Error response from daemon: No such container: x\n' })).toBe('Docker: No such container: x');
    expect(dockerErrorMessage(new Error('x'))).toBe('O Docker não respondeu.');
  });

  it('docker events: avisa a cada linha e para o processo no stop', async () => {
    const log = path.join(dir, 'events.log');
    // Fica aberto como o de verdade; no Windows quem o adaptador encerra é o lançador, e ele sai atrás.
    const wait = 'setInterval(() => { try { process.kill(process.ppid, 0); } catch { process.exit(); } }, 100); setTimeout(() => process.exit(), 30_000);';
    const fake = fakeProgram(path.join(dir, 'docker-events'), `${recordTo(log)} print('{"Type":"container"}'); ${wait}`);
    let changes = 0;
    const watch = new DockerCliResourcesAdapter(fake).watch(() => {
      changes += 1;
    });
    await vi.waitFor(() => expect(changes).toBe(1));
    watch.stop();
    const args = fs.readFileSync(log, 'utf8');
    expect(args).toContain('events --format');
    expect(args).toContain('type=container');
    expect(args).not.toContain('health_status');
  });

  it('sem Docker (binário inexistente) fica indisponível', async () => {
    expect(await new DockerCliResourcesAdapter(path.join(dir, 'nao-existe')).snapshot()).toEqual({ available: false });
  });

  it('container que sumiu entre o ps e o inspect não esconde os outros', async () => {
    // O Docker de verdade: escreve os que achou, avisa do que falta e sai com 1.
    const inspect = `print(${JSON.stringify(INSPECT)}); fs.writeSync(2, 'error: no such object: 0123456789ab\\n'); process.exit(1);`;
    const fake = fakeProgram(path.join(dir, 'docker-sumiu'), `if (args[0] === 'ps') print('0123456789ab'); if (args[0] === 'inspect') { ${inspect} }`);
    const snapshot = await new DockerCliResourcesAdapter(fake).snapshot();
    expect(snapshot.available && snapshot.containers.map((item) => item.name)).toEqual(['tech-labs-devtools-saml-idp-1', 'solto']);
  });

  it('lê com um docker falso e só chama subcomandos de leitura', async () => {
    const log = path.join(dir, 'calls.log');
    fs.writeFileSync(path.join(dir, 'inspect.json'), INSPECT);
    fs.writeFileSync(path.join(dir, 'stats.txt'), STATS);
    fs.writeFileSync(path.join(dir, 'df.json'), SYSTEM_DF);
    fs.writeFileSync(path.join(dir, 'images.txt'), IMAGES);
    const answers = { ps: 'ids.txt', inspect: 'inspect.json', stats: 'stats.txt', system: 'df.json', image: 'images.txt' };
    fs.writeFileSync(path.join(dir, 'ids.txt'), 'f21923c93deab9c7cb4ff11f104ed6746ed2b8424be0a95ea67990da59394cad');
    const answer = `print(fs.readFileSync(${JSON.stringify(`${dir}/`)} + ${JSON.stringify(answers)}[args[0]], 'utf8'));`;
    const fake = fakeProgram(path.join(dir, 'docker'), recordTo(log) + answer);
    const adapter = new DockerCliResourcesAdapter(fake);
    const snapshot = await adapter.snapshot();
    expect(snapshot.available && snapshot.containers.map((item) => [item.name, item.sizeBytes])).toEqual([
      ['tech-labs-devtools-saml-idp-1', null],
      ['solto', 12_000]
    ]);
    expect(snapshot.available && snapshot.buildCacheBytes).toBe(2_000_000_000);
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
    expect(calls.every((line) => isAllowedDockerCommand(line.split(' ')))).toBe(true);
    expect(calls.some((line) => /^(start|stop|volume rm|stats)/.test(line))).toBe(false);
    await adapter.snapshot({ stats: true });
    expect(fs.readFileSync(log, 'utf8')).toContain('stats --no-stream');
  });

  const hasDocker = (() => {
    try {
      execFileSync('docker', ['version', '--format', '{{.Server.Version}}'], { stdio: 'ignore', timeout: 5000 });
      return true;
    } catch {
      return false;
    }
  })();

  it.skipIf(!hasDocker)('Docker de verdade: lê sem erro', async () => {
    const snapshot = await new DockerCliResourcesAdapter().snapshot();
    expect(snapshot.available).toBe(true);
  }, 30_000);
});
