import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import {
  type DockerControlGateway,
  type DockerEventsGateway,
  type DockerGateway,
  type DockerSnapshot,
  type DockerWatch,
  type SnapshotOptions
} from '@bento/core-domain';
import { type DockerDiskUsage, parseSystemDf } from './dockerDiskUsage';
import { parseImages, parseInspect, parseStats } from './dockerParsers';

const execFileAsync = promisify(execFile);
const USAGE_CACHE_MS = 60_000;

/**
 * Lista fechada de subcomandos do Docker da tela Recursos (R42/FF-32): leitura, `events` com a tela
 * aberta, ligar/desligar o mesmo container, apagar volume e a limpeza do que dá para liberar
 * (`container rm` sem `-f`: o Docker recusa container ligado; `image rm` sem `-f`: recusa imagem com
 * container; `builder prune`). Nada roda dentro de um container. Sempre `execFile`/`spawn` sem shell.
 */
export const DOCKER_COMMANDS: ReadonlyArray<ReadonlyArray<string>> = [
  ['ps'],
  ['inspect'],
  ['stats', '--no-stream'],
  ['system', 'df'],
  ['volume', 'ls'],
  ['volume', 'inspect'],
  ['image', 'ls'],
  ['events'],
  ['start'],
  ['stop'],
  ['volume', 'rm'],
  ['container', 'rm'],
  ['image', 'rm'],
  ['builder', 'prune']
];

/** Só eventos que mudam a lista (o `health_status` periódico não entra). */
const EVENT_FILTERS = ['create', 'destroy', 'start', 'stop', 'die', 'rename', 'pause', 'unpause', 'mount', 'unmount'].flatMap(
  (event) => ['--filter', `event=${event}`]
);

/** Nome de container ou volume como o Docker aceita; nunca começa com "-" (não vira opção). */
const DOCKER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/;
/** Referência de imagem (`repo/app:1`, `host:5000/app@sha256:...`) ou id em hexadecimal; nunca começa com "-". */
const IMAGE_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9_./:@-]{0,254}$/;

export function isAllowedDockerCommand(args: ReadonlyArray<string>): boolean {
  return DOCKER_COMMANDS.some((allowed) => allowed.every((part, at) => args[at] === part));
}

function checkedName(name: string, pattern: RegExp = DOCKER_NAME): string {
  if (!pattern.test(name)) {
    throw new Error('Nome inválido para o Docker.');
  }
  return name;
}

/** Container que saiu entre o `ps` e o `inspect`: o Docker sai com 1, mas já escreveu os que achou. */
function foundAnyway(error: { readonly code?: unknown; readonly stdout?: string }): string {
  return (error.code === 1 && error.stdout) || '[]';
}

/** Erro do CLI em português curto: a última linha do stderr ("Error response from daemon: ..."). */
export function dockerErrorMessage(error: unknown): string {
  const stderr = (error as { stderr?: unknown }).stderr;
  const lines = (typeof stderr === 'string' ? stderr : '').trim().split('\n');
  const last = (lines[lines.length - 1] ?? '').replace(/^Error response from daemon:\s*/, '');
  if (/volume is in use/i.test(last)) {
    return 'O volume está preso a um container desligado; o Docker só o apaga depois que esse container for removido.';
  }
  if (/container is running|stop the container before/i.test(last)) {
    return 'O container está ligado; desligue antes de apagar.';
  }
  if (/image is being used|container .* is using its referenced image/i.test(last)) {
    return 'A imagem é usada por um container; o Docker não a apaga.';
  }
  return last ? `Docker: ${last}` : 'O Docker não respondeu.';
}

/** Containers, volumes e imagens pelo CLI do Docker; sem Docker (não instalado ou parado), "indisponível". */
export class DockerCliResourcesAdapter implements DockerGateway, DockerControlGateway, DockerEventsGateway {
  private usage: { readonly at: number; readonly value: DockerDiskUsage } | null = null;

  public constructor(
    private readonly dockerBinary: string = 'docker',
    private readonly now: () => number = Date.now
  ) {}

  /** `docker stats` só se pedido (tela aberta); `fresh` lê os tamanhos de novo (antes de apagar). */
  public async snapshot(options: SnapshotOptions = {}): Promise<DockerSnapshot> {
    const ids = await this.docker(['ps', '-aq', '--no-trunc']).catch(() => null);
    if (ids === null) {
      return { available: false };
    }
    if (options.fresh) {
      this.usage = null;
    }
    const list = ids.split('\n').map((id) => id.trim()).filter((id) => /^[0-9a-f]{12,64}$/.test(id));
    const [stats, inspect, usage, images] = await Promise.all([
      options.stats ? this.docker(['stats', '--no-stream', '--format', '{{json .}}']).catch(() => '') : Promise.resolve(''),
      list.length > 0 ? this.docker(['inspect', ...list]).catch(foundAnyway) : Promise.resolve('[]'),
      this.cachedUsage(),
      this.docker(['image', 'ls', '--format', '{{json .}}']).catch(() => '')
    ]);
    const containers = parseInspect(inspect, parseStats(stats)).map((item) => ({ ...item, sizeBytes: usage.containerSizes.get(item.name) ?? null }));
    return { available: true, containers, volumes: usage.volumes, images: parseImages(images), buildCacheBytes: usage.buildCacheBytes };
  }

  /** Religa o mesmo container (mesmos volumes e dados). */
  public async start(container: string): Promise<void> {
    await this.act(['start', checkedName(container)]);
  }

  /** Desliga sem remover: o container e os volumes continuam. */
  public async stop(container: string): Promise<void> {
    await this.act(['stop', checkedName(container)]);
  }

  public async removeVolume(volume: string): Promise<void> {
    await this.act(['volume', 'rm', checkedName(volume)]);
  }

  /** Sem `-f`: container ligado é recusado pelo próprio Docker. */
  public async removeStoppedContainer(container: string): Promise<void> {
    await this.act(['container', 'rm', checkedName(container)]);
  }

  /** Sem `-f`: imagem usada por algum container (mesmo parado) é recusada pelo próprio Docker. */
  public async removeUnusedImage(reference: string): Promise<void> {
    await this.act(['image', 'rm', checkedName(reference, IMAGE_REFERENCE)]);
  }

  /** Cache de build que nenhum build usa agora; o próximo build refaz o que faltar. */
  public async pruneBuildCache(): Promise<void> {
    await this.act(['builder', 'prune', '--all', '--force'], 300_000);
  }

  /** `docker events` enquanto alguém observa; cada evento zera o cache de volumes. */
  public watch(onChange: () => void): DockerWatch {
    const child = this.dockerStream(['events', '--format', '{{json .}}', '--filter', 'type=container', '--filter', 'type=volume', ...EVENT_FILTERS]);
    child.stdout?.on('data', () => {
      this.usage = null;
      onChange();
    });
    // Sem Docker o processo sai: a tela continua lendo a cada 4 s.
    child.on('error', () => undefined);
    return { stop: () => void child.kill() };
  }

  /** `system df -v` leva uns segundos: tamanhos (volumes, containers, cache de build) no máximo uma vez por minuto. */
  private async cachedUsage(): Promise<DockerDiskUsage> {
    if (this.usage && this.now() - this.usage.at < USAGE_CACHE_MS) {
      return this.usage.value;
    }
    const output = await this.docker(['system', 'df', '-v', '--format', '{{json .}}']).catch(() => null);
    const value = output ? parseSystemDf(output) : (this.usage?.value ?? { volumes: [], containerSizes: new Map(), buildCacheBytes: null });
    this.usage = { at: this.now(), value };
    return value;
  }

  private async act(args: ReadonlyArray<string>, timeout = 30_000): Promise<void> {
    try {
      // `stop` espera o container sair (até 10 s do Docker) antes de matar.
      await this.docker(args, timeout);
    } catch (error: unknown) {
      throw new Error(dockerErrorMessage(error));
    } finally {
      this.usage = null;
    }
  }

  private async docker(args: ReadonlyArray<string>, timeout = 15_000): Promise<string> {
    if (!isAllowedDockerCommand(args)) {
      throw new Error(`Comando do Docker fora da lista: ${args.slice(0, 2).join(' ')}`);
    }
    const { stdout } = await execFileAsync(this.dockerBinary, [...args], { timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
    return stdout;
  }

  private dockerStream(args: ReadonlyArray<string>): ChildProcess {
    if (!isAllowedDockerCommand(args)) {
      throw new Error(`Comando do Docker fora da lista: ${args.slice(0, 2).join(' ')}`);
    }
    return spawn(this.dockerBinary, [...args], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  }
}
