import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ciApproved } from '../../scripts/release/ci-approved.mjs';
import { nextTag } from '../../scripts/release/next-tag.mjs';
import { collectFiles, REPO_ROOT, toRelativeRepoPath } from './fitness-helpers';

const MAIN_DIR = path.join(REPO_ROOT, 'packages/desktop-shell/src/main');
const NODE_RUNTIME = path.join(MAIN_DIR, 'shared', 'nodeRuntime.ts');
/** `spawn('node'`, `command: 'node'`, `|| 'node'`: o executável não garante `node` na máquina. */
const HARDCODED_NODE = /(?:spawn|execFile|fork)\(\s*['"]node['"]|command:\s*['"]node['"]|\|\|\s*['"]node['"]/;

describe('FF-28: processo Node filho usa resolveNodeRuntime', () => {
  it('nenhum arquivo do main roda `node` fixo (no AppImage o Node é o próprio Electron)', () => {
    const violations = collectFiles(MAIN_DIR, ['.ts'])
      .filter((file) => file !== NODE_RUNTIME && HARDCODED_NODE.test(fs.readFileSync(file, 'utf-8')))
      .map(toRelativeRepoPath);
    expect(violations).toEqual([]);
  });
});

describe('FF-29: o executável fecha com o que o electron-builder precisa', () => {
  const shellDir = path.join(REPO_ROOT, 'packages/desktop-shell');
  const pkg = JSON.parse(fs.readFileSync(path.join(shellDir, 'package.json'), 'utf-8')) as {
    devDependencies: Record<string, string>;
  };
  const builderConfig = fs.readFileSync(path.join(shellDir, 'electron-builder.yml'), 'utf-8');

  it('Electron em versão exata (o electron-builder baixa o binário dessa versão)', () => {
    expect(pkg.devDependencies['electron']).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('o Theia empacotado vai para resources/theia/lib, onde o main procura', () => {
    expect(builderConfig).toContain('from: ../ide-workbench/app-browser/lib');
    expect(builderConfig).toContain('to: theia/lib');
    expect(fs.readFileSync(path.join(MAIN_DIR, 'bootstrap', 'bentoPaths.ts'), 'utf-8')).toContain(
      "path.join(process.resourcesPath, 'theia')"
    );
  });
});

const APP_BROWSER_DIR = path.join(REPO_ROOT, 'packages/ide-workbench/app-browser');
const THEIA_EXTENSION_DIR = path.join(REPO_ROOT, 'packages/ide-workbench/bento-theia-extension');
const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf-8')) as T;

describe('FF-33: extensões VS Code embutidas, com versão fixa, vão no executável', () => {
  const app = readJson<{ theiaPluginsDir?: string; theiaPlugins?: Record<string, string> }>(
    path.join(APP_BROWSER_DIR, 'package.json')
  );
  const plugins = app.theiaPlugins ?? {};

  it('Vue (Volar), TypeScript, Prettier e as gramáticas de TS, JS, HTML, CSS, SCSS e XML (código do SVG)', () => {
    expect(Object.keys(plugins).sort()).toEqual(
      [
        'Vue.volar',
        'esbenp.prettier-vscode',
        'vscode.css',
        'vscode.html',
        'vscode.javascript',
        'vscode.scss',
        'vscode.typescript',
        'vscode.typescript-language-features',
        'vscode.xml'
      ].sort()
    );
  });

  it('cada uma do Open VSX com versão exata no endereço (o build é reproduzível)', () => {
    for (const [id, url] of Object.entries(plugins)) {
      const [namespace, name] = id.split('.', 2) as [string, string];
      expect(url).toMatch(
        new RegExp(`^https://open-vsx\\.org/api/${namespace}/${name}/(\\d+\\.\\d+\\.\\d+)/file/${namespace}\\.${name}-\\1\\.vsix$`)
      );
    }
  });

  it('o build:ide baixa, o electron-builder leva e o backend carrega de <app>/plugins', () => {
    const root = readJson<{ scripts: Record<string, string> }>(path.join(REPO_ROOT, 'package.json'));
    expect(app.theiaPluginsDir).toBe('plugins');
    expect(root.scripts['build:ide']).toContain('download:plugins');
    const builderConfig = fs.readFileSync(path.join(REPO_ROOT, 'packages/desktop-shell/electron-builder.yml'), 'utf-8');
    expect(builderConfig).toContain('from: ../ide-workbench/app-browser/plugins');
    expect(builderConfig).toContain('to: theia/plugins');
  });

  it('o Volar acha o TypeScript em <app>/extensions/node_modules/typescript (dev e executável)', () => {
    const builderConfig = fs.readFileSync(path.join(REPO_ROOT, 'packages/desktop-shell/electron-builder.yml'), 'utf-8');
    expect(builderConfig).toContain('to: theia/extensions/node_modules/typescript');
    expect((app as { scripts?: Record<string, string> }).scripts?.['download:plugins']).toContain('bundled-typescript.mjs');
  });
});

describe('FF-34: a fonte do código (JetBrains Mono) vai embutida no app', () => {
  it('pacote da fonte em versão exata na extensão do Theia', () => {
    const ext = readJson<{ dependencies: Record<string, string> }>(path.join(THEIA_EXTENSION_DIR, 'package.json'));
    expect(ext.dependencies['@fontsource/jetbrains-mono']).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('o CSS da fonte é importado e o woff2 entra no bundle (dataurl), sem depender da máquina', () => {
    const contribution = fs.readFileSync(
      path.join(THEIA_EXTENSION_DIR, 'src/browser/preferences/BentoPreferenceDefaults.ts'),
      'utf-8'
    );
    expect(contribution).toContain("import '@fontsource/jetbrains-mono/400.css'");
    const esbuild = fs.readFileSync(path.join(APP_BROWSER_DIR, 'gen-esbuild.browser.mjs'), 'utf-8');
    expect(esbuild).toMatch(/'\.woff2':\s*'dataurl'/);
  });
});

describe('FF-40: a versão automática é a próxima', () => {
  it('patch a mais que a maior tag (ordem numérica); commit já com tag não publica', () => {
    expect(nextTag(['v0.1.9', 'v0.1.40', 'v0.1.8', 'rascunho'], [])).toBe('v0.1.41');
    expect(nextTag(['v0.1.40', 'v0.2.0'], [])).toBe('v0.2.1');
    expect(nextTag(['v0.1.40'], ['v0.1.40'])).toBe('');
    expect(() => nextTag([], [])).toThrow();
  });
});

describe('FF-40: a Release só pula o que o CI aprovou neste commit', () => {
  const commit = { repository: 'dono/repo', sha: 'abc', token: 't' };
  const run = { head_sha: 'abc', event: 'push', conclusion: 'success' };
  const reply = (runs: unknown[], ok = true) => async () => ({ ok, status: ok ? 200 : 403, json: async () => ({ workflow_runs: runs }) });

  it('só com um run do CI por push, verde, do mesmo SHA', async () => {
    await expect(ciApproved(commit, reply([run]))).resolves.toBe(true);
    for (const other of [{ head_sha: 'def' }, { event: 'pull_request' }, { conclusion: 'failure' }]) {
      await expect(ciApproved(commit, reply([{ ...run, ...other }]))).resolves.toBe(false);
    }
    await expect(ciApproved(commit, reply([]))).resolves.toBe(false);
  });

  it('consulta que falha roda tudo', async () => {
    await expect(ciApproved(commit, reply([run], false))).resolves.toBe(false);
    await expect(ciApproved(commit, async () => Promise.reject(new Error('sem rede')))).resolves.toBe(false);
    await expect(ciApproved(commit, async () => ({ ok: true, status: 200, json: async () => ({}) }))).resolves.toBe(false);
  });
});

describe('FF-40: CI e Release rodam o mesmo pipeline; só a Release publica, depois de tudo conferido', () => {
  const workflow = (name: string) => fs.readFileSync(path.join(REPO_ROOT, '.github/workflows', name), 'utf-8');
  const pipeline = workflow('pipeline.yml');
  const ci = workflow('ci.yml');
  const release = workflow('release.yml');

  it('CI dispara em push de branch (menos a main, que é da Release) e em PR', () => {
    expect(ci).toContain("branches: ['**', '!main']");
    expect(ci).toMatch(/^\s*pull_request:/m);
    expect(ci).toContain('group: ci-${{ github.event.pull_request.head.sha || github.sha }}');
    expect(ci).toContain('cancel-in-progress: true');
    expect(ci).toContain('uses: ./.github/workflows/pipeline.yml');
    expect(ci).not.toContain('publish: true');
  });

  it('Release confere a tag antes e usa o mesmo pipeline', () => {
    expect(release).toContain('yarn ci:verify-tag');
    expect(release).toContain('needs: tag');
    expect(release).toContain('uses: ./.github/workflows/pipeline.yml');
    expect(release).toContain('publish: true');
  });

  it('avançar a main publica a próxima versão sozinho, sem repetir número nem publicar só documentação', () => {
    expect(release).toContain('branches: [main]');
    expect(release).toContain("paths-ignore: ['docs/**', '**/*.md']");
    expect(release).toContain('group: release');
    expect(release).toContain('cancel-in-progress: false');
    expect(release).toContain('scripts/release/next-tag.mjs');
    expect(release).toContain("if: needs.tag.outputs.version != ''");
    expect(pipeline).toContain('--target "$GITHUB_SHA"');
  });

  it('CI já verde pula só as etapas 1 a 3b; publica apenas com o pacote verde e nada falho ou cancelado', () => {
    expect(release).toContain('actions: read');
    expect(release).toContain('scripts/release/ci-approved.mjs');
    expect(release).toContain("tested: ${{ needs.tag.outputs.tested == 'true' }}");
    expect(pipeline.match(/if: \$\{\{ !inputs\.tested \}\}/g)).toHaveLength(4);
    const packageJobs = pipeline.slice(pipeline.indexOf('\n  package:'), pipeline.indexOf('\n  publish:'));
    expect(packageJobs).toContain('\n  package_windows:');
    expect(packageJobs).not.toMatch(/^ {4}(if|needs):/m);
    const publishJob = pipeline.slice(pipeline.indexOf('\n  publish:'));
    for (const guard of ['!cancelled()', 'inputs.publish', "needs.package.result == 'success'", "needs.package_windows.result == 'success'", "!contains(needs.*.result, 'failure')", "!contains(needs.*.result, 'cancelled')"]) {
      expect(publishJob, guard).toContain(guard);
    }
  });

  it('pipeline: cada etapa é um script do package.json, e o ci:local roda as mesmas', () => {
    const scripts = (JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf-8')) as { scripts: Record<string, string> }).scripts;
    const stages = ['ci:workflows', 'typecheck', 'lint', 'test:fitness', 'test:unit', 'build:ide', 'build', 'ci:package', 'ci:verify-package', 'ci:verify-installer'];
    for (const stage of stages) {
      expect(scripts[stage], stage).toBeDefined();
      expect(pipeline).toContain(`run: yarn ${stage}`);
    }
    for (const stage of ['ci:workflows', 'check:all', 'build:ide', 'build', 'ci:package', 'ci:verify-package']) {
      expect(scripts['ci:local']).toContain(`yarn ${stage}`);
    }
  });

  it('revalidar a versão é um script só (release:status) que confere máquina, main, tag, CI e Release', () => {
    const scripts = (JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf-8')) as { scripts: Record<string, string> }).scripts;
    expect(scripts['release:status']).toBe('node scripts/release/status.mjs');
    const status = fs.readFileSync(path.join(REPO_ROOT, 'scripts/release/status.mjs'), 'utf-8');
    for (const check of ["'status', '--porcelain'", '@{u}', 'origin/main..HEAD', 'HEAD..origin/main', '..origin/main`', "':(exclude)docs'", '/releases/latest', '/actions/runs?head_sha=']) {
      expect(status, check).toContain(check);
    }
  });

  it('publicar depende de todas as etapas e sobe só o pacote conferido', () => {
    expect(pipeline).toContain('!cancelled() && inputs.publish');
    expect(pipeline).toContain('needs: [workflows, quality, tests, windows, package, package_windows]');
    expect(pipeline).toContain('actions/download-artifact');
    expect(pipeline.indexOf('yarn ci:verify-package')).toBeLessThan(pipeline.indexOf('actions/upload-artifact'));
    expect(pipeline).not.toContain('--publish always');
    // Só as etapas do Windows saem do Ubuntu 22.04 (o AppImage precisa da glibc antiga).
    expect([...pipeline.matchAll(/runs-on: (?!ubuntu-22\.04)(\S+)/g)].map(([, runner]) => runner)).toEqual(['windows-latest', 'windows-latest']);
    for (const job of ['windows', 'package_windows']) {
      expect(pipeline).toMatch(new RegExp(`\\n {2}${job}:\\n(?: {4}.*\\n)*? {4}runs-on: windows-latest\\n`));
    }
    // Os dois sistemas saem na mesma Release: arquivo que faltar derruba a etapa que o guarda.
    for (const file of ['Bento-IDE.AppImage', 'latest-linux.yml', 'Bento-IDE-Setup.exe', 'Bento-IDE-Setup.exe.blockmap', 'latest.yml', 'Bento-IDE-Portable.exe']) {
      expect(pipeline, file).toContain(`packages/desktop-shell/dist/${file}\n`);
    }
    expect(pipeline.match(/if-no-files-found: error/g)).toHaveLength(2);
  });
});

describe('FF-93: o Bento instalado procura versão no repositório que publica', () => {
  it('quem confere, quem avisa e quem baixa usam o repositório do electron-builder.yml', () => {
    const [, owner, repo] = /owner: (\S+)\n {2}repo: (\S+)/.exec(fs.readFileSync(path.join(REPO_ROOT, 'packages/desktop-shell/electron-builder.yml'), 'utf-8')) ?? [];
    const places = ['README.md', 'docs/distribuicao.md', 'packages/desktop-shell/package.json', 'packages/desktop-shell/src/main/bootstrap/buildAppUpdate.ts', 'scripts/release/status.mjs'];
    for (const file of places) {
      const cited = [...fs.readFileSync(path.join(REPO_ROOT, file), 'utf-8').matchAll(/([\w-]+)\/Bento-IDE(?![.\w-])/g)].map(([match]) => match);
      expect(new Set(cited), file).toEqual(new Set([`${owner}/${repo}`]));
    }
  });
});

describe('FF-91: o pacote do Windows instala, atualiza e sai sem encerrar terminal (R83)', () => {
  const read = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf-8');
  const config = read('packages/desktop-shell/electron-builder.yml');
  const common = config.slice(0, config.indexOf('\nwin:'));
  const windows = config.slice(config.indexOf('\nwin:'));

  it('instalador e Portable x64, cada um com seu nome, sem pedir administrador', () => {
    expect(windows).toMatch(/target: nsis\n\s+arch: x64[\s\S]*target: portable\n\s+arch: x64/);
    expect(windows).toContain('artifactName: Bento-IDE-Setup.${ext}');
    expect(windows).toContain('artifactName: Bento-IDE-Portable.${ext}');
    expect(windows).toContain('perMachine: false');
  });

  it('abrir o Portable duas vezes não apaga os arquivos do que já está aberto', () => {
    // `true` é a pasta por abertura; `false` ou um nome dá uma pasta só, que o segundo Portable apaga ao abrir e ao sair.
    expect(windows).toMatch(/^\s+unpackDirName: true$/m);
  });

  it('o ícone traz do 16 ao 256, que a barra de tarefas e o Explorer pedem', () => {
    const icon = fs.readFileSync(path.join(REPO_ROOT, 'packages/desktop-shell/build/icon.ico'));
    const sizes = Array.from({ length: icon.readUInt16LE(4) }, (_, index) => icon[6 + 16 * index] || 256);
    expect(sizes).toEqual([256, 128, 64, 48, 32, 24, 16]);
  });

  it('serviço de sessões e node-pty ficam fora do asar, e só no pacote do Windows', () => {
    expect(windows).toContain('- out/main/sessionService.js');
    expect(windows).toContain('to: app.asar.unpacked/node_modules/node-pty');
    expect(common).not.toMatch(/node-pty|sessionService/);
  });

  it('desinstalar só apaga a cópia dos programas, nunca configuração nem worktree', () => {
    const script = read('packages/desktop-shell/build/installer.nsh');
    const removed = [...script.matchAll(/^\s*(?:Delete|RMDir(?: \/r)?) "([^"]+)"/gm)].map(([, target]) => target);
    expect(removed).toHaveLength(3);
    expect(removed.every((target) => target?.startsWith('$LOCALAPPDATA\\bento\\runtime'))).toBe(true);
    expect(config).not.toContain('deleteAppDataOnUninstall');
  });
});
