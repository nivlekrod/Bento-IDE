import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { type ComposeProject } from '@bento/core-domain';
import { z } from 'zod';

const execFileAsync = promisify(execFile);

/** Lista fechada do compose (R69/FF-32): só leitura e checagem, nunca sobe nem derruba nada. */
export const COMPOSE_COMMANDS: ReadonlyArray<ReadonlyArray<string>> = [
  ['compose', 'version', '--short'],
  ['compose', 'config', '--format', 'json'],
  ['compose', 'config', '--quiet']
];

export type ComposeEnv = Readonly<Record<string, string>>;

const configSchema = z.object({
  name: z.string(),
  services: z
    .record(
      z.object({
        container_name: z.string().optional(),
        volumes: z.array(z.object({ type: z.string(), source: z.string().optional(), read_only: z.boolean().optional() })).optional(),
        ports: z
          .array(z.object({ target: z.number(), published: z.union([z.string(), z.number()]).optional(), protocol: z.string().optional(), host_ip: z.string().optional() }))
          .optional(),
        depends_on: z.record(z.object({ condition: z.string().optional() })).optional()
      })
    )
    .optional()
});

function inside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** `docker compose config --format json` → nome resolvido e serviços; app = monta com escrita uma pasta de `directory`. */
export function parseComposeConfig(output: string, directory: string): ComposeProject {
  const config = configSchema.parse(JSON.parse(output));
  const services = Object.entries(config.services ?? {}).map(([name, service]) => ({
    name,
    codeMount: (service.volumes ?? []).some((mount) => mount.type === 'bind' && mount.source !== undefined && !mount.read_only && inside(mount.source, directory)),
    dependsOn: Object.entries(service.depends_on ?? {}).map(([dependency, spec]) => ({ service: dependency, condition: spec.condition ?? 'service_started' })),
    ports: (service.ports ?? []).map((port) => ({
      target: port.target,
      published: port.published === undefined ? null : String(port.published),
      protocol: port.protocol ?? null,
      hostIp: port.host_ip ?? null
    })),
    containerName: service.container_name ?? null
  }));
  return { name: config.name, services };
}

/** "2.24.0", "v2.29.1-desktop.1", "5.8.1" → tem `!override`/`!reset` (≥ 2.24)? */
export function supportsMergeTags(version: string | null): boolean {
  const match = /(\d+)\.(\d+)/.exec(version ?? '');
  const [major, minor] = [Number(match?.[1] ?? 0), Number(match?.[2] ?? 0)];
  return major > 2 || (major === 2 && minor >= 24);
}

/** O compose de verdade, só para ler a configuração da pasta; o ambiente do Bento não vaza (sem `COMPOSE_*` herdado). */
export class DockerComposeCliAdapter {
  public constructor(private readonly dockerBinary: string = 'docker') {}

  public async version(): Promise<string | null> {
    return (await this.compose(['compose', 'version', '--short'], { cwd: process.cwd(), env: {} }).catch(() => null))?.trim() ?? null;
  }

  public async config(directory: string, env: ComposeEnv = {}): Promise<ComposeProject> {
    return parseComposeConfig(await this.compose(['compose', 'config', '--format', 'json'], { cwd: directory, env }), directory);
  }

  /** Confere que a configuração com o arquivo do Bento é aceita; erro curto do compose se não for. */
  public async check(directory: string, env: ComposeEnv): Promise<void> {
    await this.compose(['compose', 'config', '--quiet'], { cwd: directory, env });
  }

  private async compose(args: ReadonlyArray<string>, options: { readonly cwd: string; readonly env: ComposeEnv }): Promise<string> {
    if (!COMPOSE_COMMANDS.some((allowed) => allowed.length === args.length && allowed.every((part, at) => args[at] === part))) {
      throw new Error(`Comando do compose fora da lista: ${args.join(' ')}`);
    }
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('COMPOSE_')));
    try {
      const { stdout } = await execFileAsync(this.dockerBinary, [...args], { cwd: options.cwd, env: { ...inherited, ...options.env }, timeout: 20_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
      return stdout;
    } catch (error: unknown) {
      const stderr = String((error as { stderr?: unknown }).stderr ?? '').trim().split('\n').pop();
      throw new Error(stderr ? `docker compose: ${stderr}` : 'docker compose não respondeu.');
    }
  }
}
