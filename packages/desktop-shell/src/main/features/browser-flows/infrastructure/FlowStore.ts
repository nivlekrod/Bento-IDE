import { promises as fs } from 'node:fs';
import path from 'node:path';
import { relativeLabel } from '@bento/core-domain';
import { ensureRecordingsFolder } from '../../recordings';
import { CHECK_TOOL, checkCode, type FlowCheck, hasVerification } from './flowChecks';
import { leakedSecret, referencedNames, replaceLiterals, substitutionTable } from './flowLiterals';
import { readSecrets, type Secrets, scrubSecrets } from './flowSecrets';
import { type FlowRecorder, type RecordedStep } from './FlowRecorder';
import { type FlowRunner, type FlowRunResult } from './FlowRunner';

const FLOWS_RELATIVE_DIR = '.bento/fluxos';
const EXTENSION = '.flow.js';

const UNVERIFIED = 'Fluxo sem asserção: ok só quer dizer que nenhum passo deu erro. Salve de novo com checks.';

export interface FlowSaveInput {
  readonly workspaceDirectory: string;
  readonly name: string;
  readonly drop: ReadonlyArray<number>;
  readonly checks: ReadonlyArray<FlowCheck>;
  /** Parâmetro → valor digitado na exploração: o literal vira `params.<nome>` no arquivo. */
  readonly params?: Readonly<Record<string, string>>;
}

export interface FlowSaveResult {
  readonly file: string;
  readonly steps: number;
  readonly verified: boolean;
  /** Só nomes: parâmetros e segredos que entraram no lugar de valores digitados. */
  readonly params: string[];
  readonly secrets: string[];
  /** Parâmetros pedidos cujo valor não apareceu como texto inteiro em nenhum passo. */
  readonly unmatched?: string[];
}

export interface FlowStoreDeps {
  readonly recorder: FlowRecorder;
  readonly runner: FlowRunner;
  /** Endpoint CDP do navegador da aba (sobe o navegador se preciso) e mostra a aba Navegador. */
  readonly endpointFor: (tabId: string) => Promise<string>;
}

/** Texto do arquivo: cabeçalho e um `// passo N · ferramenta` antes do código de cada passo. */
export function flowSource(name: string, steps: ReadonlyArray<RecordedStep>, date = new Date()): string {
  const header = [
    `// Fluxo "${name}", gravado pelo Bento em ${date.toISOString().slice(0, 10)} a partir do bento-browser.`,
    '// Repita com run_saved_flow. Cada passo recebe `page` e `expect` (Playwright), `params` (do pedido) e',
    '// `secrets` (de .bento/segredos.env, nunca escritos aqui); pode editar à vontade.',
    ''
  ];
  return [...header, ...steps.flatMap((step, index) => [`// passo ${index + 1} · ${step.tool}`, step.code, ''])].join('\n');
}

/** Só os parâmetros e segredos que o fluxo usa; falta algum: erro com o nome (nunca o valor). */
function variablesFor(source: string, params: Readonly<Record<string, string>>, secrets: Secrets) {
  const names = referencedNames(source);
  const missingParam = names.params.find((name) => params[name] === undefined);
  if (missingParam) {
    throw new Error(`Falta o parâmetro ${missingParam}: passe params: { "${missingParam}": "..." } no run_saved_flow.`);
  }
  const missingSecret = names.secrets.find((key) => secrets[key] === undefined);
  if (missingSecret) {
    throw new Error(`Falta o segredo ${missingSecret} em .bento/segredos.env (linha ${missingSecret}=valor).`);
  }
  return { params: { ...params }, secrets: Object.fromEntries(names.secrets.map((key) => [key, secrets[key] ?? ''])) };
}

/** Erro e URL voltam para a IA: valor de segredo vira `<segredo:CHAVE>`. */
function scrubResult(result: FlowRunResult, secrets: Secrets): FlowRunResult {
  const clean = (text: string | undefined) => (text === undefined ? undefined : scrubSecrets(text, secrets));
  const error = clean(result.error);
  const url = clean(result.url);
  return { ...result, ...(error === undefined ? {} : { error }), ...(url === undefined ? {} : { url }) };
}

/** Fluxos salvos em `<aba>/.bento/fluxos` (o `.bento` é ignorado pelo git). */
export class FlowStore {
  public constructor(private readonly deps: FlowStoreDeps) {}

  public preview(tabId: string): ReadonlyArray<RecordedStep> {
    return this.deps.recorder.recorded(tabId);
  }

  public async save(tabId: string, input: FlowSaveInput): Promise<FlowSaveResult> {
    const recorded = this.deps.recorder.recorded(tabId).filter((_step, index) => !input.drop.includes(index + 1));
    if (recorded.length === 0) {
      throw new Error('Nenhum passo do bento-browser para salvar desde o último save_flow.');
    }
    const secrets = await readSecrets(input.workspaceDirectory);
    const table = substitutionTable(input.params ?? {}, secrets);
    const used = new Set<string>();
    const parameterized = recorded.map((step) => {
      const replaced = replaceLiterals(step.code, table);
      replaced.used.forEach((expression) => used.add(expression));
      return { tool: step.tool, code: replaced.code };
    });
    const steps = [...parameterized, ...input.checks.map((check) => ({ tool: CHECK_TOOL, code: checkCode(check) }))];
    const source = flowSource(input.name, steps);
    const leaked = leakedSecret(source, secrets);
    if (leaked) {
      throw new Error(`O valor do segredo ${leaked} aparece dentro de um passo (não como texto inteiro): tire o passo com drop ou refaça.`);
    }
    const dir = await this.folder(input.workspaceDirectory);
    await fs.writeFile(path.join(dir, `${input.name}${EXTENSION}`), source, { mode: 0o600 });
    this.deps.recorder.clear(tabId);
    const names = referencedNames([...used].join(' '));
    const unmatched = Object.keys(input.params ?? {}).filter((name) => !names.params.includes(name));
    const file = `${FLOWS_RELATIVE_DIR}/${input.name}${EXTENSION}`;
    return { file, steps: steps.length, verified: hasVerification(source), ...names, ...(unmatched.length > 0 ? { unmatched } : {}) };
  }

  public async list(workspaceDirectory: string): Promise<string[]> {
    const names = await fs.readdir(path.join(workspaceDirectory, FLOWS_RELATIVE_DIR)).catch(() => [] as string[]);
    return names.filter((item) => item.endsWith(EXTENSION)).map((item) => item.slice(0, -EXTENSION.length)).sort();
  }

  public async run(tabId: string, workspaceDirectory: string, name: string, params: Readonly<Record<string, string>> = {}): Promise<FlowRunResult> {
    const flowFile = path.join(workspaceDirectory, FLOWS_RELATIVE_DIR, `${name}${EXTENSION}`);
    if (!(await fs.stat(flowFile).catch(() => null))?.isFile()) {
      throw new Error(`Fluxo "${name}" não existe. Salve com save_flow ou veja os salvos com run_saved_flow sem name.`);
    }
    const source = await fs.readFile(flowFile, 'utf8');
    const secrets = await readSecrets(workspaceDirectory);
    const vars = variablesFor(source, params, secrets);
    const recordings = await ensureRecordingsFolder(workspaceDirectory);
    const screenshotFile = path.join(recordings, `${name}-falha.png`);
    const result = scrubResult(await this.deps.runner.run({ endpoint: await this.deps.endpointFor(tabId), flowFile, screenshotFile, vars }), secrets);
    const shown = result.screenshot ? { ...result, screenshot: relativeLabel(result.screenshot, workspaceDirectory) } : result;
    // Sem asserção, "ok" não prova que o fluxo chegou onde devia (a página pode mudar sem erro).
    return result.ok && !hasVerification(source) ? { ...shown, warning: UNVERIFIED } : shown;
  }

  private async folder(workspaceDirectory: string): Promise<string> {
    // Garante o `.bento/.gitignore` (mesma pasta das gravações) antes de gravar o fluxo.
    await ensureRecordingsFolder(workspaceDirectory);
    const dir = path.join(workspaceDirectory, FLOWS_RELATIVE_DIR);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    return dir;
  }
}
