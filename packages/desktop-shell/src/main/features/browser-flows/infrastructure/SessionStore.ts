import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { readIfExists } from '../../../shared/heldFiles';
import { ensureRecordingsFolder } from '../../recordings';
import { checkCode, type FlowCheck } from './flowChecks';
import { readSecrets, scrubSecrets } from './flowSecrets';
import { type FlowRunner } from './FlowRunner';
import { type FlowStore } from './FlowStore';

const SESSIONS_RELATIVE_DIR = '.bento/sessoes';
const CHECK_TEXT = z.string().min(1).max(300);
const metaSchema = z.object({
  login_flow: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/).optional(),
  check: z.union([z.object({ url_contains: CHECK_TEXT }), z.object({ text_visible: CHECK_TEXT }), z.object({ text_hidden: CHECK_TEXT })]).optional(),
  url: z.string().max(2000).optional()
});

type SessionMeta = z.infer<typeof metaSchema>;

export interface SessionRequest {
  readonly profile: string;
  readonly check?: FlowCheck | undefined;
  readonly loginFlow?: string | undefined;
}

export interface SessionUseResult {
  readonly profile: string;
  readonly restored: boolean;
  readonly renewed: boolean;
  readonly ok: boolean;
  /** Por que não deu certo, sem valor de segredo. */
  readonly reason?: string;
}

export interface SessionStoreDeps {
  readonly runner: FlowRunner;
  readonly flows: FlowStore;
  readonly endpointFor: (tabId: string) => Promise<string>;
}

/**
 * Perfis de login da aba em `<aba>/.bento/sessoes` (0600, fora do git): `<perfil>.json` com cookies e
 * localStorage (só o processo à parte lê e escreve) e `<perfil>.meta.json` com o fluxo de login e a
 * asserção que diz se a sessão ainda vale. Sessão vencida + fluxo de login: renova sozinho, sem IA.
 */
export class SessionStore {
  public constructor(private readonly deps: SessionStoreDeps) {}

  public async save(tabId: string, workspaceDirectory: string, request: SessionRequest) {
    const dir = await this.folder(workspaceDirectory);
    const meta = await this.updateMeta(dir, request);
    const saved = await this.capture(tabId, dir, request.profile, meta);
    if (!saved.ok) {
      throw new Error(`Sessão não salva: ${saved.error ?? 'a asserção falhou'}.`);
    }
    return { profile: request.profile, file: `${SESSIONS_RELATIVE_DIR}/${request.profile}.json`, cookies: saved.cookies ?? 0, origins: saved.origins ?? 0 };
  }

  public async use(tabId: string, workspaceDirectory: string, request: SessionRequest): Promise<SessionUseResult> {
    const dir = await this.folder(workspaceDirectory);
    const meta = await this.updateMeta(dir, request);
    const file = path.join(dir, `${request.profile}.json`);
    const exists = (await fs.stat(file).catch(() => null))?.isFile() === true;
    if (!exists && !meta.login_flow) {
      throw new Error(`Perfil "${request.profile}" não existe: entre no app e chame save_session, ou passe login_flow.`);
    }
    const restored = exists ? await this.restore(tabId, file, meta) : { ok: false, error: 'sem sessão salva' };
    const base = { profile: request.profile, restored: exists, renewed: false };
    if (restored.ok) {
      return { ...base, ok: true };
    }
    if (!meta.login_flow) {
      return { ...base, ok: false, reason: `Sessão vencida e sem login_flow: ${restored.error ?? ''}` };
    }
    return { ...base, ...(await this.renew(tabId, workspaceDirectory, { dir, meta, loginFlow: meta.login_flow, profile: request.profile })) };
  }

  private async restore(tabId: string, file: string, meta: SessionMeta) {
    return this.deps.runner.session({ endpoint: await this.deps.endpointFor(tabId), action: 'restore', file, url: meta.url, checks: checksOf(meta) });
  }

  /** Refaz o login pelo fluxo salvo (segredos de `.bento/segredos.env`) e guarda a sessão nova. */
  private async renew(tabId: string, workspaceDirectory: string, job: { dir: string; meta: SessionMeta; loginFlow: string; profile: string }) {
    const login = await this.deps.flows.run(tabId, workspaceDirectory, job.loginFlow);
    if (!login.ok) {
      return { ok: false, reason: `Fluxo de login "${job.loginFlow}" falhou no passo ${login.failedStep ?? '?'}: ${login.error ?? ''}` };
    }
    const saved = await this.capture(tabId, job.dir, job.profile, job.meta);
    const secrets = await readSecrets(workspaceDirectory);
    return saved.ok ? { renewed: true, ok: true } : { renewed: false, ok: false, reason: scrubSecrets(`Depois do login, a asserção falhou: ${saved.error ?? ''}`, secrets) };
  }

  /** Grava a sessão atual (se a asserção passar) e lembra a URL de onde ela foi salva. */
  private async capture(tabId: string, dir: string, profile: string, meta: SessionMeta) {
    const file = path.join(dir, `${profile}.json`);
    const saved = await this.deps.runner.session({ endpoint: await this.deps.endpointFor(tabId), action: 'save', file, checks: checksOf(meta) });
    if (saved.ok && saved.url) {
      await writeMeta(dir, profile, { ...meta, url: saved.url });
    }
    return saved;
  }

  private async updateMeta(dir: string, request: SessionRequest): Promise<SessionMeta> {
    const raw = (await readIfExists(path.join(dir, `${request.profile}.meta.json`))) ?? '{}';
    const parsed = metaSchema.safeParse(parseJson(raw));
    const meta: SessionMeta = {
      ...(parsed.success ? parsed.data : {}),
      ...(request.check ? { check: request.check } : {}),
      ...(request.loginFlow ? { login_flow: request.loginFlow } : {})
    };
    if (request.check || request.loginFlow) {
      await writeMeta(dir, request.profile, meta);
    }
    return meta;
  }

  private async folder(workspaceDirectory: string): Promise<string> {
    // Garante o `.bento/.gitignore` antes de gravar a sessão.
    await ensureRecordingsFolder(workspaceDirectory);
    const dir = path.join(workspaceDirectory, SESSIONS_RELATIVE_DIR);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    return dir;
  }
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function checksOf(meta: SessionMeta): string[] {
  return meta.check ? [checkCode(meta.check)] : [];
}

async function writeMeta(dir: string, profile: string, meta: SessionMeta): Promise<void> {
  await fs.writeFile(path.join(dir, `${profile}.meta.json`), JSON.stringify(meta), { mode: 0o600 });
}
