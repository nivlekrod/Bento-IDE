import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeComposeName, planWorktreeCompose, type WorktreeComposePlan } from '@bento/core-domain';
import { type ComposeEnv, type DockerComposeCliAdapter, supportsMergeTags } from './DockerComposeCliAdapter';

/** Ordem em que o compose procura o arquivo na pasta. */
const COMPOSE_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];
const OVERRIDE_FILES = ['compose.override.yaml', 'compose.override.yml', 'docker-compose.override.yaml', 'docker-compose.override.yml'];

export interface WorktreeComposeRequest {
  readonly tabId: string;
  /** Pasta da aba: uma worktree de um repositório só (criada pelo `create_worktree` ou adotada). */
  readonly directory: string;
  readonly tabIndex: number;
  readonly portOffset: number;
}

export interface WorktreeComposeEnv {
  /** Vai no `environment` da sessão tmux da aba; vazio = compose isolado, como sempre foi. */
  readonly environment: ComposeEnv;
  /** Uma linha para a pessoa: o que ficou compartilhado e onde o app desta aba roda, ou por que não. */
  readonly notice: string;
}

async function firstExisting(directory: string, names: ReadonlyArray<string>): Promise<string | null> {
  for (const name of names) {
    if (await fs.stat(path.join(directory, name)).then((stat) => stat.isFile(), () => false)) {
      return path.join(directory, name);
    }
  }
  return null;
}

/** Pasta original de uma worktree de repositório único (`.git` arquivo → `<original>/.git/worktrees/<nome>`). */
async function originalOf(directory: string): Promise<string | null> {
  const pointer = (await fs.readFile(path.join(directory, '.git'), 'utf-8').catch(() => ''))
    .match(/^gitdir:\s*(.+)$/m)?.[1]
    ?.trim();
  const match = pointer ? /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(path.resolve(directory, pointer)) : null;
  return match?.[1] ?? null;
}

const skipped = (reason: string): WorktreeComposeEnv => ({ environment: {}, notice: `Containers isolados nesta aba: ${reason}.` });

function sharedNotice(plan: Extract<WorktreeComposePlan, { kind: 'share' }>): string {
  const apps = plan.apps.map((app) => `${app.service} desta aba roda como ${app.clone}${app.ports.length > 0 ? ` na porta ${app.ports.join(', ')}` : ''}`);
  return [`Containers: infra compartilhada com o projeto "${plan.projectName}"`, ...apps].join('; ') + '.';
}

/**
 * Ambiente do compose da sessão tmux de uma aba em worktree (R69): `COMPOSE_PROJECT_NAME` igual ao da
 * pasta original (só sem `name:` e sem `COMPOSE_*` no `.env`) e, se houver app, `COMPOSE_FILE` com um
 * arquivo do Bento (`<config>/compose-overrides/<aba>.yaml`, 0600) conferido pelo próprio compose.
 * Qualquer dúvida ou falha: ambiente vazio (isolado, como antes) e o motivo no aviso (R55).
 */
export class WorktreeComposeEnvAdapter {
  public constructor(
    private readonly compose: DockerComposeCliAdapter,
    private readonly overridesDir: string
  ) {}

  public async envFor(request: WorktreeComposeRequest): Promise<WorktreeComposeEnv> {
    try {
      const result = await this.resolve(request);
      if (!result.environment.COMPOSE_FILE) {
        // Sem app separado (ou isolado agora): arquivo de uma leitura anterior não fica para trás.
        await this.remove(request.tabId);
      }
      return result;
    } catch (error: unknown) {
      await this.remove(request.tabId);
      return skipped(error instanceof Error ? error.message : 'o compose não respondeu');
    }
  }

  /** Apaga o arquivo do compose da aba (ao fechar a aba). */
  public async remove(tabId: string): Promise<void> {
    await fs.unlink(this.overrideOf(tabId)).catch(() => undefined);
  }

  private async resolve(request: WorktreeComposeRequest): Promise<WorktreeComposeEnv> {
    const original = await originalOf(request.directory);
    const baseFile = await firstExisting(request.directory, COMPOSE_FILES);
    if (!original || !baseFile || !(await firstExisting(original, COMPOSE_FILES))) {
      return { environment: {}, notice: '' };
    }
    if (await firstExisting(request.directory, OVERRIDE_FILES)) {
      return skipped('o projeto tem compose.override, que o Bento não junta');
    }
    const dotEnv = await fs.readFile(path.join(request.directory, '.env'), 'utf-8').catch(() => '');
    if (/^\s*(?:export\s+)?COMPOSE_FILE\s*=/m.test(dotEnv)) {
      return skipped('o .env do projeto já escolhe os arquivos do compose');
    }
    const [version, worktree, originalProject] = await Promise.all([this.compose.version(), this.compose.config(request.directory), this.compose.config(original)]);
    const plan = planWorktreeCompose({
      worktree,
      original: originalProject,
      worktreeDefaultName: normalizeComposeName(path.basename(request.directory)),
      baseFile,
      tabIndex: request.tabIndex,
      portOffset: request.portOffset,
      supportsMergeTags: supportsMergeTags(version)
    });
    return plan.kind === 'skip' ? skipped(plan.reason) : this.apply(request, plan, baseFile);
  }

  private async apply(request: WorktreeComposeRequest, plan: Extract<WorktreeComposePlan, { kind: 'share' }>, baseFile: string): Promise<WorktreeComposeEnv> {
    if (!plan.override) {
      return { environment: { COMPOSE_PROJECT_NAME: plan.projectName }, notice: sharedNotice(plan) };
    }
    const file = this.overrideOf(request.tabId);
    if (`${baseFile}${file}`.includes(path.delimiter)) {
      return skipped(`o caminho tem "${path.delimiter}", que o COMPOSE_FILE usa como separador`);
    }
    await fs.mkdir(this.overridesDir, { recursive: true, mode: 0o700 });
    await fs.writeFile(file, plan.override, { encoding: 'utf-8', mode: 0o600 });
    const environment = { COMPOSE_PROJECT_NAME: plan.projectName, COMPOSE_FILE: `${baseFile}${path.delimiter}${file}` };
    await this.compose.check(request.directory, environment);
    return { environment, notice: sharedNotice(plan) };
  }

  private overrideOf(tabId: string): string {
    return path.join(this.overridesDir, `${tabId.replace(/[^A-Za-z0-9_-]/g, '_')}.yaml`);
  }
}
