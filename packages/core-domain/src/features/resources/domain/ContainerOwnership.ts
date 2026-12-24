import { isInsideDirectory, relativeLabel } from '../../../shared';
import { type ContainerInfo, type EnvironmentInfo } from './ResourcePorts';

/** O que a tela precisa saber das pastas para dizer de quem é cada container. */
export interface OwnershipContext {
  readonly projectRoot: string;
  readonly environments: ReadonlyArray<EnvironmentInfo>;
  /** Títulos das abas abertas em cada pasta (chave: a pasta do ambiente, como no inventário). */
  readonly tabTitles?: ReadonlyMap<string, ReadonlyArray<string>>;
}

/** Ambiente (o mais interno) cujo código o container monta com escrita, ou null se não monta código nenhum. */
function codeEnvironment(container: ContainerInfo, context: OwnershipContext): EnvironmentInfo | null {
  const sources = container.bindSources ?? [];
  const matches = context.environments.filter((env) => sources.some((source) => isInsideDirectory(source, env.directory)));
  return matches.sort((left, right) => right.directory.length - left.directory.length)[0] ?? null;
}

function environmentName(env: EnvironmentInfo, context: OwnershipContext): string {
  const title = context.tabTitles?.get(env.directory)?.[0];
  if (title) {
    return `da aba ${title}`;
  }
  return env.isRoot ? 'da raiz' : `de ${relativeLabel(env.directory, context.projectRoot)}`;
}

/** Primeira porta publicada na máquina ("3353→3000/tcp" → "3353"). */
export function publishedPort(ports: ReadonlyArray<string>): string | null {
  return ports.map((port) => /^(\d+)→/.exec(port)?.[1]).find((port): port is string => port !== undefined) ?? null;
}

/**
 * "Quem é de quem": o container que monta com escrita o código de uma pasta é daquela aba ("código da
 * aba X, porta 3353"); o que não monta código (banco, fila, cache) é infraestrutura compartilhada.
 */
export function ownerOf(container: ContainerInfo, context: OwnershipContext): string {
  const env = codeEnvironment(container, context);
  if (!env) {
    return `compartilhado, ${container.state === 'running' ? 'de pé' : 'parado'}`;
  }
  const port = publishedPort(container.ports);
  return `código ${environmentName(env, context)}${port ? `, porta ${port}` : ''}`;
}
