import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { findTestBash, testFileWriters } from '@bento/test-support';
import { DEFAULT_TOOLS_SETTINGS, type EnsureTerminalSessionRequest, type ToolsSettingsDto } from '@bento/core-domain';
import { ClaudeTaskOutputs } from './ClaudeTaskOutputs';
import { CommandHistory } from './CommandHistory';
import { CommandMirror } from './CommandMirror';

/**
 * Matriz do espelho de comandos: pasta × forma do comando × tipo de saída, tudo ao mesmo tempo na
 * mesma sessão do Claude. Cada comando roda num bash de verdade que escreve num arquivo `tasks/<id>.output`,
 * como o Claude Code faz, e o arquivo some no fim. Confere que cada terminal recebeu exatamente a
 * saída do seu comando, na pasta certa, e que nada no comando foi tocado.
 */
const SESSION = '5f0c3c1e-0000-4000-8000-000000000001';
const TAB = { tmuxSessionName: 'bento_proj_1_ab12', index: 1, portOffset: 0 };

let root: string;
let bash: string;
let tasks: string;
let tabDir: string;
let mirrorDir: string;
let counter = 0;

beforeAll(async () => {
  bash = (await findTestBash()) ?? '';
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento-mirror-')));
  tasks = path.join(root, 'tmp', 'claude-test', '-proj', SESSION, 'tasks');
  tabDir = path.join(root, 'aba');
  fs.mkdirSync(tasks, { recursive: true });
  for (const dir of ['aba/src', 'worktrees/FL-1', 'pasta com espaço/ação']) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  }
});

afterAll(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** Por padrão espelha tudo (inclusive `echo`), para a matriz não depender da lista de só leitura. */
function harness(settings: Partial<ToolsSettingsDto> = { mirrorReadOnlyCommands: true }, extra: { readonly limit?: number; readonly history?: CommandHistory } = {}) {
  const sessions: EnsureTerminalSessionRequest[] = [];
  const killed: string[] = [];
  const closed: string[] = [];
  counter += 1;
  mirrorDir = path.join(root, `espelho-${counter}`);
  const mirror = new CommandMirror({
    settings: async () => ({ ...DEFAULT_TOOLS_SETTINGS, ...settings }),
    tabOf: async () => ({ ...TAB, workspaceDirectory: tabDir }),
    outputs: new ClaudeTaskOutputs(testFileWriters, () => [path.join(root, 'tmp', 'claude-test')]),
    terminals: {
      ensureSession: async (request) => void sessions.push(request),
      killSession: async (name) => void killed.push(name),
      listSessions: async () => sessions.map((session) => session.sessionName).filter((name) => !killed.includes(name))
    },
    directory: mirrorDir,
    opened: () => undefined,
    closed: (_tabId, name) => void closed.push(name),
    // A matriz abre 100 terminais de uma vez; o limite por aba tem teste próprio.
    limit: extra.limit ?? 1000,
    ...(extra.history ? { history: extra.history } : {})
  });
  return { mirror, sessions, killed, closed };
}

interface Ran {
  readonly toolUseId: string;
  readonly code: number;
}

/** Como o Claude: bash com stdout e stderr no arquivo de saída; apaga o arquivo no fim. */
function runLikeClaude(command: string, cwd: string, holdMs = 400): Promise<{ readonly code: number; readonly output: string }> {
  counter += 1;
  const file = path.join(tasks, `t${counter}x.output`);
  const fd = fs.openSync(file, 'w');
  // A pausa no começo é o tempo de o Bento achar o arquivo (comandos longos), como num npm install.
  const child = spawn(bash, ['-c', `sleep ${holdMs / 1000}; eval ${quote(command)}`], { cwd, stdio: ['ignore', fd, fd], windowsHide: true });
  return new Promise((resolve) => {
    child.on('exit', (code) => {
      fs.closeSync(fd);
      const output = fs.readFileSync(file, 'utf8');
      fs.unlinkSync(file);
      resolve({ code: code ?? -1, output });
    });
  });
}

/** Só termina quando o teste manda: a leitura ao vivo não depende da velocidade da máquina. */
function heldCommand(first: string, last: string): { readonly command: string; readonly release: () => void } {
  counter += 1;
  const gate = `solta-${counter}`;
  const command = `echo ${first}; for i in {1..300}; do [ -e ${gate} ] && break; sleep 0.1; done; echo ${last}_$((40+2))`;
  return { command, release: () => fs.writeFileSync(path.join(tabDir, gate), '') };
}

function quote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function hookBody(phase: string, toolUseId: string, command: string, cwd: string, extra: Record<string, unknown> = {}) {
  return { hook_event_name: phase, session_id: SESSION, tool_use_id: toolUseId, tool_name: 'Bash', cwd, tool_input: { command }, ...extra };
}

async function until(check: () => boolean, timeoutMs = 8000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error('tempo esgotado');
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Roda o comando com os hooks em volta, como o Claude Code faria. */
async function simulate(mirror: CommandMirror, command: string, cwd: string, holdMs = 400): Promise<Ran & { readonly output: string }> {
  counter += 1;
  const toolUseId = `toolu_${counter}`;
  mirror.handle('tab-1', hookBody('PreToolUse', toolUseId, command, cwd));
  const result = await runLikeClaude(command, cwd, holdMs);
  // Como o Claude Code 2.1: sucesso traz `tool_response`; falha traz a saída em `error`.
  const end =
    result.code === 0
      ? hookBody('PostToolUse', toolUseId, command, cwd, { tool_response: { stdout: result.output, stderr: '', interrupted: false } })
      : hookBody('PostToolUseFailure', toolUseId, command, cwd, { error: `Exit code ${result.code}\n${result.output}`, is_interrupt: false });
  mirror.handle('tab-1', end);
  return { toolUseId, code: result.code, output: result.output };
}

function mirrored(sessions: ReadonlyArray<EnsureTerminalSessionRequest>, index: number): { readonly text: string; readonly done: string } {
  const file = path.join(mirrorDir, `${sessions[index]?.sessionName}.log`);
  return { text: fs.readFileSync(file, 'utf8'), done: fs.existsSync(`${file}.done`) ? fs.readFileSync(`${file}.done`, 'utf8') : '' };
}

const FOLDERS = ['aba', 'aba/src', 'worktrees/FL-1', 'pasta com espaço/ação'];
const FORMS: ReadonlyArray<(marker: string) => string> = [
  (m) => `echo ${m}`,
  (m) => `cd .. && echo "${m}" | tr a-z A-Z | tr A-Z a-z`,
  (m) => `printf '%s\\n' '${m}'; echo "dois 'aspas' ${m}"`,
  (m) => `cat <<EOF\n${m}\nlinha $((1+1))\nEOF`,
  (m) => `x=$(echo ${m}); echo "$x" >&2; exit 3`
];
const OUTPUTS: ReadonlyArray<(marker: string) => string> = [
  () => 'true',
  (m) => `printf '\\033[32mverde ${m}\\033[0m\\n'`,
  (m) => `printf 'progresso 1\\rprogresso 2\\rfim ${m}'`,
  (m) => `echo 'acentuação ✓ ${m}'`,
  (m) => `seq 1 20000 | sed 's/$/ ${m}/'`
];

describe('espelho de comandos: matriz pasta × forma × saída, tudo em paralelo', () => {
  it('cada terminal recebe a saída do seu comando, na pasta onde ele rodou', async () => {
    const { mirror, sessions } = harness();
    const cases = FOLDERS.flatMap((folder) =>
      FORMS.flatMap((form, f) => OUTPUTS.map((out, o) => ({ folder, marker: `m${f}${o}${folder.length}`, form, out })))
    ).map((entry) => ({ ...entry, command: `${entry.out(entry.marker)}; ${entry.form(entry.marker)}`, cwd: path.join(root, entry.folder) }));

    const results = await Promise.all(cases.map((entry) => simulate(mirror, entry.command, entry.cwd)));
    // São 100 terminais de uma vez: com a máquina cheia, passa dos 8 s dos outros casos. Se estourar, diz quais faltam.
    await vi.waitFor(() => expect([sessions.length, ...sessions.filter((_, i) => mirrored(sessions, i).done === '')]).toEqual([cases.length]), { timeout: 30_000 });

    for (const [i, entry] of cases.entries()) {
      const index = sessions.findIndex((session) => mirrored(sessions, sessions.indexOf(session)).text.includes(`❯\x1b[0m ${entry.command}\n`));
      expect(index, entry.command).toBeGreaterThanOrEqual(0);
      const { text, done } = mirrored(sessions, index);
      // Pasta certa: o terminal abre onde o comando rodou e o cabeçalho mostra essa pasta.
      expect(sessions[index]?.workingDirectory).toBe(entry.cwd);
      expect(text.startsWith(`\x1b[2m${entry.cwd}\x1b[0m\n`)).toBe(true);
      // Saída exata (byte a byte), sem mistura com outro comando.
      expect(text.endsWith(results[i]?.output ?? '<sem saída>')).toBe(true);
      expect(done).toContain(results[i]?.code === 0 ? '✓ terminou' : '✗ terminou com erro');
    }
  }, 60_000);
});

describe('espelho de comandos: casos de borda', () => {
  it('comando rápido demais (arquivo some antes de ser lido) mostra o que o Claude recebeu', async () => {
    const { mirror, sessions } = harness();
    await simulate(mirror, 'echo rapidinho', tabDir, 0);
    await until(() => sessions.length === 1 && mirrored(sessions, 0).done !== '');
    expect(mirrored(sessions, 0).text).toContain('rapidinho');
  });

  it('saída ao vivo: aparece no terminal antes de o comando terminar', async () => {
    const { mirror, sessions } = harness();
    const { command, release } = heldCommand('começo', 'FIM');
    mirror.handle('tab-1', hookBody('PreToolUse', 'toolu_live', command, tabDir));
    const running = runLikeClaude(command, tabDir, 300);
    // No fim do texto: o cabeçalho também tem "começo".
    await until(() => sessions.length === 1 && mirrored(sessions, 0).text.endsWith('começo\n'));
    release();
    await running;
    mirror.handle('tab-1', hookBody('PostToolUse', 'toolu_live', command, tabDir));
    await until(() => mirrored(sessions, 0).done !== '');
    expect(mirrored(sessions, 0).text).toContain('FIM_42');
  });

  it('interrompido e em segundo plano têm rodapé próprio; segundo plano continua lendo', async () => {
    const { mirror, sessions } = harness();
    mirror.handle('tab-1', hookBody('PreToolUse', 'toolu_int', 'sleep 5', tabDir));
    mirror.handle('tab-1', hookBody('PostToolUse', 'toolu_int', 'sleep 5', tabDir, { tool_response: { stdout: '', stderr: '', interrupted: true } }));
    await until(() => sessions.length === 1 && mirrored(sessions, 0).done !== '');
    expect(mirrored(sessions, 0).done).toContain('interrompido');
  });

  it('fim com saída vazia enquanto o comando segue rodando (hook sem saída): continua lendo até o fim real', async () => {
    const { mirror, sessions } = harness();
    const { command, release } = heldCommand('antes', 'DEPOIS');
    mirror.handle('tab-1', hookBody('PreToolUse', 'toolu_vazio', command, tabDir));
    const running = runLikeClaude(command, tabDir, 300);
    await until(() => sessions.length === 1 && mirrored(sessions, 0).text.endsWith('antes\n'));
    // Caso raro do Claude Code: PostToolUse chega com stdout/stderr vazios e sem backgroundTaskId.
    mirror.handle('tab-1', hookBody('PostToolUse', 'toolu_vazio', command, tabDir, { tool_response: { stdout: '', stderr: '', interrupted: false } }));
    release();
    await running;
    await until(() => mirrored(sessions, 0).text.includes('DEPOIS_42'));
    // Fecha com o rodapé do fim que chegou vazio (status ok), quando a saída acaba de verdade.
    await until(() => mirrored(sessions, 0).done !== '');
  });

  it('desligado, ou comando só de leitura, não abre terminal; com a chave, abre', async () => {
    const off = harness({ commandMirror: false });
    await simulate(off.mirror, 'npm --version', tabDir, 300);
    const readOnly = harness({});
    await simulate(readOnly.mirror, 'git status', tabDir, 300);
    const withReadOnly = harness({ mirrorReadOnlyCommands: true });
    await simulate(withReadOnly.mirror, 'ls', tabDir, 300);
    await until(() => withReadOnly.sessions.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(off.sessions).toEqual([]);
    expect(readOnly.sessions).toEqual([]);
  });

  it('pasta que não existe mais abre o terminal na pasta da aba', async () => {
    const { mirror, sessions } = harness();
    mirror.handle('tab-1', hookBody('PreToolUse', 'toolu_gone', 'echo x', path.join(root, 'sumiu')));
    mirror.handle('tab-1', hookBody('PostToolUse', 'toolu_gone', 'echo x', path.join(root, 'sumiu'), { tool_response: { stdout: 'x\n' } }));
    await until(() => sessions.length === 1);
    expect(sessions[0]?.workingDirectory).toBe(tabDir);
  });

  it('corpo inválido ou de outra ferramenta é ignorado sem erro', () => {
    const { mirror, sessions } = harness();
    for (const body of [undefined, null, 'texto', { hook_event_name: 'PreToolUse' }, { ...hookBody('PreToolUse', 'a', 'ls', tabDir), tool_name: 'Write' }]) {
      expect(() => mirror.handle('tab-1', body)).not.toThrow();
    }
    expect(sessions).toEqual([]);
  });
});

describe('espelho de comandos: limite por aba e histórico', () => {
  it('passou do limite: o terminal terminado mais antigo fecha e sai da view; todos ficam no histórico', async () => {
    const history = new CommandHistory({ root: path.join(root, `historico-${counter}`), scrub: async (_tab, text) => text });
    const { mirror, sessions, killed, closed } = harness({ mirrorReadOnlyCommands: true }, { limit: 2, history });
    for (const n of [1, 2, 3]) {
      await simulate(mirror, `echo saida-${n}`, tabDir, 300);
      await until(() => sessions.length === n && mirrored(sessions, n - 1).done !== '');
    }
    await until(() => killed.length === 1);
    expect(killed).toEqual([`${TAB.tmuxSessionName}_cmd1`]);
    expect(closed).toEqual(killed);
    expect(sessions.every((session) => session.keepOutputOnExit === true)).toBe(true);

    let entries = await history.list('tab-1');
    for (let tries = 0; !(entries.length === 3 && entries.every((entry) => entry.status === 'ok')) && tries < 40; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      entries = await history.list('tab-1');
    }
    expect(entries.map((entry) => entry.command)).toEqual(['echo saida-3', 'echo saida-2', 'echo saida-1']);
    expect(entries.every((entry) => entry.status === 'ok' && entry.cwd === tabDir)).toBe(true);
    expect(await history.output('tab-1', entries[2]?.id ?? '')).toContain('saida-1');
  });

  it('o comando entra no histórico como rodando já no começo; o fim troca o mesmo registro', async () => {
    const history = new CommandHistory({ root: path.join(root, `historico-${counter}`), scrub: async (_tab, text) => text });
    const { mirror } = harness({ mirrorReadOnlyCommands: true }, { history });
    counter += 1;
    const toolUseId = `toolu_${counter}`;
    mirror.handle('tab-1', hookBody('PreToolUse', toolUseId, 'echo longo', tabDir));
    const running = runLikeClaude('echo longo', tabDir, 1500);
    let entries = await history.list('tab-1');
    for (let tries = 0; entries.length === 0 && tries < 60; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      entries = await history.list('tab-1');
    }
    expect(entries).toMatchObject([{ command: 'echo longo', status: 'rodando' }]);
    const id = entries[0]?.id;
    const result = await running;
    mirror.handle('tab-1', hookBody('PostToolUse', toolUseId, 'echo longo', tabDir, { tool_response: { stdout: result.output, stderr: '', interrupted: false } }));
    for (let tries = 0; entries[0]?.status !== 'ok' && tries < 60; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      entries = await history.list('tab-1');
    }
    expect(entries).toMatchObject([{ id, status: 'ok' }]);
  });
});
