import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DockerCliResourcesAdapter } from './DockerCliResourcesAdapter';

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', timeout: 120_000 }).trim();
/** O Docker do Windows também roda no modo de containers Windows, que não tem a imagem do teste. */
const hasDocker = (() => {
  try {
    return docker('version', '--format', '{{.Server.Os}}') === 'linux';
  } catch {
    return false;
  }
})();

const suffix = `${process.pid}-${Date.now()}`;
const container = `bento-test-db-${suffix}`;
const volume = `bento-test-dados-${suffix}`;
const stopped = `bento-test-parado-${suffix}`;
const ownTag = `bento-test-img:${suffix}`;

async function stateOf(adapter: DockerCliResourcesAdapter): Promise<string | undefined> {
  const snapshot = await adapter.snapshot();
  return snapshot.available ? snapshot.containers.find((item) => item.name === container)?.state : undefined;
}

/** Docker de verdade, sem janela: desligar e religar o mesmo container mantém o dado do volume. */
describe.skipIf(!hasDocker)('ações do Docker (integração real)', () => {
  const adapter = new DockerCliResourcesAdapter();

  beforeAll(() => {
    docker('volume', 'create', volume);
    docker('run', '-d', '--name', container, '-v', `${volume}:/data`, 'alpine:3', 'sh', '-c', 'echo dado-intacto > /data/x && exec sleep 600');
  }, 180_000);

  afterAll(() => {
    for (const args of [['rm', '-f', container], ['rm', '-f', stopped], ['volume', 'rm', '-f', volume], ['image', 'rm', ownTag]]) {
      try {
        execFileSync('docker', args, { stdio: 'ignore' });
      } catch {
        // Já saiu no próprio teste.
      }
    }
  }, 60_000);

  it('desliga, religa e o dado no volume continua', async () => {
    expect(await stateOf(adapter)).toBe('running');
    await adapter.stop(container);
    expect(await stateOf(adapter)).toBe('exited');
    await adapter.start(container);
    expect(await stateOf(adapter)).toBe('running');
    expect(docker('exec', container, 'cat', '/data/x')).toBe('dado-intacto');
  }, 90_000);

  it('limpeza: container ligado é recusado, o parado sai; imagem própria sem container sai; leitura traz id e tamanho', async () => {
    docker('create', '--name', stopped, 'alpine:3', 'true');
    docker('tag', 'alpine:3', ownTag);
    const snapshot = await adapter.snapshot({ fresh: true });
    const created = snapshot.available ? snapshot.containers.find((item) => item.name === stopped) : undefined;
    expect(created?.imageId).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(snapshot.available && snapshot.images.find((item) => item.reference === ownTag)?.id).toMatch(/^[0-9a-f]{12}/);
    await expect(adapter.removeStoppedContainer(container)).rejects.toThrow('O container está ligado');
    await adapter.removeStoppedContainer(stopped);
    expect(docker('ps', '-aq', '--filter', `name=^${stopped}$`)).toBe('');
    await adapter.removeUnusedImage(ownTag);
    expect(docker('image', 'ls', '-q', ownTag)).toBe('');
    expect(docker('image', 'ls', '-q', 'alpine:3')).not.toBe('');
  }, 90_000);

  it('volume montado não sai; com o container removido, sai', async () => {
    await expect(adapter.removeVolume(volume)).rejects.toThrow(/Docker|preso/);
    docker('rm', '-f', container);
    await adapter.removeVolume(volume);
    expect(docker('volume', 'ls', '-q', '--filter', `name=${volume}`)).toBe('');
  }, 60_000);
});
