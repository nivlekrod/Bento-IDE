import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectFiles, extractImportSpecifiers, REPO_ROOT, toRelativeRepoPath } from './fitness-helpers';
import { resolveRelative } from './fitness-sources';

const MAIN_DIR = path.join(REPO_ROOT, 'packages/desktop-shell/src/main');
const PRODUCTION_DIRS = [
  'packages/core-domain/src',
  'packages/desktop-shell/src',
  'packages/ide-workbench/bento-theia-extension/src'
].map((dir) => path.join(REPO_ROOT, dir));

function read(file: string): string {
  return fs.readFileSync(file, 'utf-8');
}

/** Parâmetros `(_event, payload: Tipo) =>` dos handlers de IPC. */
const HANDLER_PARAMS = /\(\s*_?(?:e|event)\b[^,()]*,\s*(\w+)\s*(?::\s*([^)]+?))?\s*\)\s*=>/g;

describe('FF-07: IPC só confia no que validou (zod)', () => {
  it('payload de handler chega como unknown e o arquivo valida com .parse()', () => {
    const files = collectFiles(MAIN_DIR, ['.ts']).filter((file) => file.includes('/ipc/'));
    const violations: string[] = [];
    for (const file of files) {
      const content = read(file);
      const params = [...content.matchAll(HANDLER_PARAMS)];
      for (const [, name, type] of params) {
        if (type?.trim() !== 'unknown') {
          violations.push(`${toRelativeRepoPath(file)}: parâmetro "${name}" precisa ser unknown (é "${type ?? 'sem tipo'}")`);
        }
      }
      if (params.length > 0 && !content.includes('.parse(')) {
        violations.push(`${toRelativeRepoPath(file)}: recebe payload e não valida com zod`);
      }
    }
    expect(violations).toEqual([]);
  });
});

describe('FF-08: nada escuta fora da máquina', () => {
  it('todo listen() e porta de depuração ficam presos a 127.0.0.1', () => {
    const violations: string[] = [];
    for (const file of collectFiles(MAIN_DIR, ['.ts'])) {
      const content = read(file);
      content.split('\n').forEach((line, index) => {
        // O serviço de sessões do Windows atende num named pipe (a prova está no teste de baixo).
        const sessionPipe = /\.listen\(address\b/.test(line) && /\/(SessionServer|sessionService)\.ts$/.test(toRelativeRepoPath(file));
        if (/\.listen\(\s*[^)\s]/.test(line) && !line.includes("'127.0.0.1'") && !sessionPipe) {
          violations.push(`${toRelativeRepoPath(file)}:${index + 1} listen sem 127.0.0.1`);
        }
      });
      if (content.includes('--remote-debugging-port') && !content.includes('--remote-debugging-address=127.0.0.1')) {
        violations.push(`${toRelativeRepoPath(file)}: porta de depuração sem --remote-debugging-address=127.0.0.1`);
      }
    }
    expect(violations).toEqual([]);
  });
});

describe('FF-89: sessões de terminal do Windows só para o próprio Bento da pessoa (R82)', () => {
  const folder = path.join(MAIN_DIR, 'features/session-service/infrastructure');

  it('o serviço recusa endereço que não seja pipe desta máquina e só atende quem prova ter o segredo', () => {
    const server = read(path.join(folder, 'SessionServer.ts'));
    expect(server).toMatch(/const LOCAL_PIPE = '\\\\\\\\\.\\\\pipe\\\\';/);
    expect(server).toMatch(/if \(!address\.startsWith\(LOCAL_PIPE\)\) \{\s*throw/);
    expect(server).toMatch(/if \(!trusted\) \{\s*greet\(message as object\);\s*return;/);
  });

  it('o app nunca carrega o que só o serviço usa: o node-pty não vai no AppImage, e o Bento nem abriria', () => {
    const TYPE_ONLY = /import (?:type )?\{(?:\s*(?:type )?[\w$]+,?)+\s*\} from '[^']+';/g;
    const packages = new Set<string>();
    const visited = new Set([path.join(MAIN_DIR, 'bootstrap/index.ts')]);
    for (const file of visited) {
      const loaded = read(file).replace(TYPE_ONLY, (line) => (line.startsWith('import type') || !/[{,]\s*(?!type )[\w$]/.test(line) ? '' : line));
      for (const spec of extractImportSpecifiers(loaded)) {
        const target = spec.startsWith('.') ? resolveRelative(file, spec) : null;
        if (target) {
          visited.add(target);
        } else {
          packages.add(spec);
        }
      }
    }
    expect(visited.size).toBeGreaterThan(200);
    expect([...packages]).toContain('electron');
    expect([...packages].filter((name) => name === 'node-pty' || name.startsWith('@xterm/'))).toEqual([]);
  });

  it('o Theia fala a mesma versão do protocolo que o serviço', () => {
    const versionIn = (file: string) => /PROTOCOL_VERSION = (\d+)/.exec(read(file))?.[1];
    const theia = path.join(REPO_ROOT, 'packages/ide-workbench/bento-theia-extension/src/node/session-service/sessionView.ts');
    expect(versionIn(theia)).toBe(versionIn(path.join(folder, 'sessionProtocol.ts')));
  });
});

describe('FF-09: config e segredos só legíveis pela própria pessoa', () => {
  it('repositórios JSON, cofre e identidade do MCP gravam 0600 em pasta 0700', () => {
    const sensitive = /(JsonFile\w*Repository|Vault\w*|McpIdentity|IdeMcpRuntime|sessionAddress)\.ts$/;
    const files = collectFiles(MAIN_DIR, ['.ts']).filter((file) => sensitive.test(file));
    const violations: string[] = [];
    for (const file of files) {
      const content = read(file);
      if (/writeFile/.test(content) && !content.includes('0o600')) {
        violations.push(`${toRelativeRepoPath(file)}: grava arquivo sem mode 0o600`);
      }
      if (/fs\.mkdir|mkdirSync/.test(content) && !content.includes('0o700')) {
        violations.push(`${toRelativeRepoPath(file)}: cria pasta sem mode 0o700`);
      }
    }
    expect(files.length).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });
});

describe('FF-10: nenhum segredo ou dado pessoal no código', () => {
  it('sem chave da Anthropic, Bearer fixo ou e-mail pessoal em código de produção', () => {
    const patterns = [/sk-ant-[A-Za-z0-9_-]{8,}/, /Bearer [A-Za-z0-9._-]{20,}/, /[\w.+-]+@(gmail|hotmail|outlook|yahoo)\.com/i];
    const violations: string[] = [];
    for (const file of PRODUCTION_DIRS.flatMap((dir) => collectFiles(dir, ['.ts', '.tsx']))) {
      const content = read(file);
      patterns.filter((pattern) => pattern.test(content)).forEach((pattern) => {
        violations.push(`${toRelativeRepoPath(file)} casa ${pattern}`);
      });
    }
    expect(violations).toEqual([]);
  });
});

describe('FF-30: MCP do IDE abre fora da aba, mas só escreve dentro dela', () => {
  const TOOLS_DIR = path.join(MAIN_DIR, 'features/ide-mcp/application/tools');
  const THEIA_DIR = path.join(REPO_ROOT, 'packages/ide-workbench/bento-theia-extension/src');

  it('só as ferramentas de abrir usam o acesso de leitura (pasta vinculada)', () => {
    const allowed = new Set(['OpenTools.ts', 'ToolHelpers.ts']);
    const violations = collectFiles(TOOLS_DIR, ['.ts'])
      .filter((file) => !file.endsWith('.spec.ts') && !allowed.has(path.basename(file)))
      .filter((file) => /'view'|resolveForViewing/.test(read(file)))
      .map(toRelativeRepoPath);
    expect(violations).toEqual([]);
  });

  it('cópia de arquivo fora do projeto: só o abrir usa, é só leitura, fica na config do Bento e recusa segredo', () => {
    const users = collectFiles(TOOLS_DIR, ['.ts'])
      .filter((file) => !file.endsWith('.spec.ts') && /copyForViewing|resolveAnywhere/.test(read(file)))
      .map((file) => path.basename(file));
    expect(users).toEqual(['OpenTools.ts']);
    const adapter = read(path.join(MAIN_DIR, 'features/ide-mcp/infrastructure/OutsideFilesAdapter.ts'));
    expect(adapter).toContain('fs.chmod(copy, 0o400)');
    expect(adapter).toContain('isSensitivePath(absolutePath, this.deps.home)');
    expect(read(path.join(MAIN_DIR, 'bootstrap/buildClaudeTerminal.ts'))).toMatch(/resolveEnvOrConfigFile\('BENTO_OUTSIDE_COPIES_DIR'/);
  });

  it('abrir arquivo de fora não vira pasta do workspace do Theia (sem watcher nem indexação)', () => {
    const violations = collectFiles(THEIA_DIR, ['.ts', '.tsx'])
      .filter((file) => /\b(addRoot|spliceRoots)\s*\(/.test(read(file)))
      .map(toRelativeRepoPath);
    expect(violations).toEqual([]);
  });
});

describe('FF-31: lista "Modificados" de uma aba nunca mostra o que outra aba mexeu', () => {
  const REVIEW_DIR = path.join(MAIN_DIR, 'features/code-review/infrastructure');

  it('fora da pasta da aba, só o registro da aba decide (sem varrer worktrees do repositório nem usar a data)', () => {
    const files = ['SessionChangedFiles.ts', 'OutsideTabChanges.ts'].map((name) => path.join(REVIEW_DIR, name));
    const violations = files.filter((file) => /'worktree',\s*'list'|sessionStartedAtMs/.test(read(file))).map(toRelativeRepoPath);
    expect(violations).toEqual([]);
  });

  it('o hook do Bash nunca grava o comando, só caminhos que existem e sem URL/credencial', () => {
    const linux = read(path.join(MAIN_DIR, 'platform/linuxClaudeHooks.ts'));
    expect(linux).toContain("grep -v -E '://|@'");
    expect(linux).toContain('[ -e "$p" ]');
    const windows = read(path.join(MAIN_DIR, 'platform/claudeHooks.ts'));
    expect(windows).toContain("-match '://|@|");
    expect(windows).toContain('[IO.File]::Exists($full)');
  });
});

describe('FF-32: tela Recursos age só pela lista fechada; MCP só lê', () => {
  // R42 ampliado (limpeza geral do Docker): `container rm`, `image rm` e `builder prune`, sem `-f` nos dois primeiros.
  const RESOURCES_DIRS = [path.join(MAIN_DIR, 'features/resources'), path.join(REPO_ROOT, 'packages/core-domain/src/features/resources')];
  const ADAPTER = path.join(MAIN_DIR, 'features/resources/infrastructure/DockerCliResourcesAdapter.ts');
  const REMOVAL = path.join(MAIN_DIR, 'features/resources/infrastructure/GitWorktreeRemovalAdapter.ts');
  // R69: o compose da aba em worktree só lê a configuração, com lista fechada própria (FF-44).
  const COMPOSE = path.join(MAIN_DIR, 'features/worktree-compose/infrastructure/DockerComposeCliAdapter.ts');
  const ALLOWED = [
    'ps',
    'inspect',
    'stats --no-stream',
    'system df',
    'volume ls',
    'volume inspect',
    'image ls',
    'events',
    'start',
    'stop',
    'volume rm',
    'container rm',
    'image rm',
    'builder prune'
  ];
  const resourceFiles = RESOURCES_DIRS.flatMap((dir) => collectFiles(dir, ['.ts'])).filter((file) => !file.endsWith('.spec.ts'));
  const argsOf = (raw: string) => [...raw.matchAll(/'([^']+)'/g)].map((part) => part[1]).join(' ');

  it('só o adaptador do Docker (e o do compose, R69) chama o binário docker', () => {
    const callers = PRODUCTION_DIRS.flatMap((dir) => collectFiles(dir, ['.ts', '.tsx']))
      .filter((file) => !/\.spec\.tsx?$/.test(file) && file !== ADAPTER && file !== COMPOSE && /['"`]docker['"`]/.test(read(file)))
      .map(toRelativeRepoPath);
    expect(callers).toEqual([]);
  });

  it('a lista de subcomandos é fechada, toda chamada começa por um deles e nada usa shell', () => {
    const content = read(ADAPTER);
    const list = /DOCKER_COMMANDS[^=]*=\s*\[([\s\S]*?)\n\];/.exec(content)?.[1] ?? '';
    expect([...list.matchAll(/\[([^\]]*)\]/g)].map((match) => argsOf(match[1] ?? ''))).toEqual(ALLOWED);
    const calls = [...content.matchAll(/this\.(?:docker|act|dockerStream)\(\[([^\]]*)\]/g)].map((match) => argsOf(match[1] ?? ''));
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((call) => !ALLOWED.some((allowed) => call === allowed || call.startsWith(`${allowed} `)))).toEqual([]);
    expect(content).not.toMatch(/shell:\s*true|\bexec\(|execSync/);
  });

  it('nada da feature remove container ou imagem, roda algo em container ou apaga pasta com rm', () => {
    const forbidden = /\b(?:fs\.(?:rm|rmdir|unlink|writeFile|rename)|rmSync|unlinkSync)\b|'(?:prune|add|rm|kill|down|restart|exec|run|create)'/;
    // Remoções permitidas: `volume rm`, `container rm`, `image rm` e `builder prune` (só no adaptador);
    // EVENT_FILTERS são nomes de eventos do `docker events`, não comandos.
    const clean = (content: string) =>
      content
        .replace(/'(?:volume|container|image)',\s*'rm'/g, '')
        .replace(/'builder',\s*'prune'/g, '')
        .replace(/EVENT_FILTERS = \[[^\]]*\]/, '');
    const violations = resourceFiles.filter((file) => forbidden.test(clean(read(file)))).map(toRelativeRepoPath);
    expect(violations).toEqual([]);
  });

  it('container e imagem só saem sem -f (o Docker recusa o ligado e a imagem com container); a ação relê sem cache', () => {
    const content = read(ADAPTER);
    const removals = [...content.matchAll(/this\.act\(\['(?:container|image)', 'rm'([^\]]*)\]/g)].map((match) => match[1] ?? '');
    expect(removals).toHaveLength(2);
    expect(removals.filter((args) => /'-f'|--force/.test(args))).toEqual([]);
    const reclaim = read(path.join(REPO_ROOT, 'packages/core-domain/src/features/resources/application/ReclaimSpaceUseCase.ts'));
    expect(reclaim).toMatch(/execute\(tabId, \{ measureDisk: false, fresh: true \}\)/);
  });

  it('worktree só sai por `git worktree remove`, no adaptador de remoção', () => {
    const using = (pattern: RegExp) => resourceFiles.filter((file) => pattern.test(read(file))).map(toRelativeRepoPath);
    expect(using(/removeWorktree\(/)).toEqual([toRelativeRepoPath(REMOVAL)]);
    // `removeFolder` é `rm`: a tela Recursos nunca usa. O comando em si mora no `WorktreeRemover` (FF-84).
    expect(using(/removeFolder|'remove'/)).toEqual([]);
    expect(read(REMOVAL)).toMatch(/removeWorktree\(mainRepo, repo, \{ force, /);
    expect(read(path.join(MAIN_DIR, 'platform/worktreeRemover.ts'))).toMatch(/\['worktree', 'remove', \.\.\.\(force \? \['--force'\] : \[\]\)/);
  });

  it('ferramenta da IA continua só a leitura `list_environment_resources`', () => {
    const tools = read(path.join(MAIN_DIR, 'features/ide-mcp/application/tools/ResourceTools.ts'));
    expect([...tools.matchAll(/name: '([^']+)'/g)].map((match) => match[1])).toEqual(['list_environment_resources']);
  });
});

describe('FF-36: espelho de comandos só observa o Claude', () => {
  const MIRROR_DIR = path.join(MAIN_DIR, 'features/command-mirror/infrastructure');
  const sources = ['CommandMirrorHooks.ts', 'CommandMirror.ts', 'MirrorRun.ts', 'OutputPump.ts', 'ClaudeTaskOutputs.ts'].map((name) => read(path.join(MIRROR_DIR, name)));

  it('o hook nunca reescreve o comando nem decide permissão, e a rota responde sem corpo', () => {
    const hooks = ['platform/claudeHooks.ts', 'platform/linuxClaudeHooks.ts'].map((name) => read(path.join(MAIN_DIR, name)));
    expect([...sources, ...hooks].join('\n')).not.toMatch(/updatedInput|permissionDecision|hookSpecificOutput/);
    // O Claude só recebe hook escrito pelo `ClaudeHooks` do sistema.
    expect(sources.join('\n')).not.toContain("type: 'command'");
    const browserTap = read(path.join(MAIN_DIR, 'features/browser-flows/infrastructure/BrowserToolTap.ts'));
    expect(browserTap).not.toMatch(/updatedInput|permissionDecision|hookSpecificOutput|updatedMCPToolOutput/);
    const server = read(path.join(MAIN_DIR, 'features/ide-mcp/infrastructure/IdeMcpHttpServer.ts'));
    expect(server).toMatch(/this\.hookFor\(request\.url\)\?\.\(session\.tabId, message\);\s*return send\(response, 204\);/);
  });

  it('a saída do Claude só é lida: nada grava, move ou apaga na pasta dele', () => {
    const outputs = read(path.join(MIRROR_DIR, 'ClaudeTaskOutputs.ts'));
    expect(outputs).not.toMatch(/writeFile|appendFile|rm\(|unlink|rename/);
    const pump = read(path.join(MIRROR_DIR, 'OutputPump.ts'));
    expect(pump).toContain("fs.open(sourcePath, 'r')");
  });
});
