import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserHereWarnings, BROWSER_CONTROL_TOOLS } from './tools/BrowserControlTools';
import { PAGE_TOOLS, recordingWarnings, type ClickRequest, type PageGateway } from './tools/PageTools';
import { RECORDING_MACRO_TOOLS } from './tools/RecordingMacroTools';
import { judgeVideo, type VideoFacts } from './tools/videoChecks';
import { type ToolContext } from './ToolTypes';

let root: string;
const clicks: ClickRequest[] = [];
const gifs: string[] = [];
const GOOD: VideoFacts = { seconds: 4, width: 800, height: 600, frames: 100, bytes: 90_000, samples: 8, distinct: 6, content: { width: 800, height: 600 } };
let facts: VideoFacts = GOOD;

const page: PageGateway = {
  click: async (_tab, request) => {
    clicks.push(request);
    return { clicked: true, method: 'normal', url: 'http://localhost:3000/' };
  },
  viewport: async () => ({ width: 1280, height: 720, dpr: 1, pages: 1, url: 'http://localhost:3000/' }),
  scroll: async () => ({ scrollY: 0, scrollHeight: 720, viewportHeight: 720, atBottom: true, container: 'page', url: 'http://localhost:3000/' }),
  here: async () => ({ port: 39301, url: 'http://localhost:3000/', pages: 1, mcpPorts: [39301], backgroundPorts: [] }),
  close: async () => undefined
};

function context(options: { page?: PageGateway; inspect?: boolean } = {}): ToolContext {
  const recordings = {
    toGif: async (video: string) => {
      gifs.push(video);
      return { frames: 4, bytes: 99 };
    },
    addFlow: async () => ({ workspaceId: 'w', elements: 3 }),
    ...(options.inspect === false ? {} : { inspectVideo: async () => facts })
  };
  return {
    tabId: 't',
    workspaceDirectory: root,
    projectDirectory: root,
    bridge: { call: async () => null },
    fileOrigin: { describe: async () => 'x' },
    resources: { forTab: () => Promise.reject(new Error('x')) },
    recordings,
    ...(options.page ? { page: options.page } : {})
  } as ToolContext;
}

async function run(name: string, args: unknown, ctx: ToolContext): Promise<Record<string, unknown>> {
  const tool = [...PAGE_TOOLS, ...RECORDING_MACRO_TOOLS].find((item) => item.name === name);
  return JSON.parse(await tool!.run(args, ctx)) as Record<string, unknown>;
}

beforeAll(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bento-page-tools-')));
  fs.mkdirSync(path.join(root, '.bento', 'gravacoes'), { recursive: true });
  fs.writeFileSync(path.join(root, '.bento', 'gravacoes', 'video-1.webm'), 'x');
});
afterAll(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('click_smart', () => {
  it('um alvo só; name só com role; navegador desligado vira erro claro', async () => {
    await expect(run('click_smart', { text: 'a', selector: '#b' }, context({ page }))).rejects.toThrow('só um alvo');
    await expect(run('click_smart', { text: 'a', name: 'b' }, context({ page }))).rejects.toThrow('name só vale junto com role');
    await expect(run('click_smart', { text: 'a', mode: 'force' }, context({ page }))).rejects.toThrow();
    await expect(run('click_smart', { text: 'a' }, context())).rejects.toThrow('desligado');
  });

  it('manda o alvo e o modo (auto por padrão) e devolve o resultado compacto', async () => {
    expect(await run('click_smart', { role: 'button', name: 'Salvar', exact: true }, context({ page }))).toEqual({ clicked: true, method: 'normal', url: 'http://localhost:3000/' });
    await run('click_smart', { selector: '#x', mode: 'dom', nth: 1 }, context({ page }));
    expect(clicks).toEqual([
      { target: { role: 'button', name: 'Salvar' }, mode: 'auto', exact: true },
      { target: { selector: '#x' }, mode: 'dom', nth: 1 }
    ]);
  });
});

describe('prepare_recording', () => {
  it('devolve o size exato da janela; sem aviso numa janela boa', async () => {
    expect(await run('prepare_recording', {}, context({ page }))).toEqual({ size: { width: 1280, height: 720 }, dpr: 1, pages: 1, url: 'http://localhost:3000/', warnings: [] });
  });

  it('janela minúscula e várias abas viram aviso', () => {
    expect(recordingWarnings({ width: 390, height: 800, dpr: 2, pages: 3, url: '' })).toEqual([
      expect.stringContaining('Janela pequena demais (390x800)'),
      expect.stringContaining('3 abas abertas')
    ]);
  });
});

describe('judgeVideo', () => {
  it('vídeo bom: sem aviso; vazio por duração ou por quadros', () => {
    expect(judgeVideo(GOOD, { width: 800, height: 600 })).toEqual({ empty: false, warnings: [] });
    expect(judgeVideo({ ...GOOD, seconds: 1, distinct: 1 }).empty).toBe(true);
    expect(judgeVideo({ ...GOOD, frames: 1 }).empty).toBe(true);
  });

  it('resolução diferente da pedida, página no canto, tudo cinza e imagem parada viram aviso', () => {
    expect(judgeVideo(GOOD, { width: 1280, height: 720 }).warnings).toEqual(['Resolução 800x600, esperada 1280x720.']);
    expect(judgeVideo({ ...GOOD, content: { width: 300, height: 200 } }).warnings).toEqual([expect.stringContaining('A página ocupa só ~300x200 de 800x600')]);
    expect(judgeVideo({ ...GOOD, content: null }).warnings).toEqual([expect.stringContaining('todo cinza')]);
    expect(judgeVideo({ ...GOOD, distinct: 1 }).warnings).toEqual([expect.stringContaining('não muda')]);
  });
});

describe('finish_recording e check_video conferem o vídeo', () => {
  it('vídeo vazio: erro claro e nenhum GIF', async () => {
    facts = { ...GOOD, seconds: 1, frames: 25, bytes: 1600, distinct: 1 };
    gifs.length = 0;
    await expect(run('finish_recording', { title: 'Login' }, context())).rejects.toThrow('Vídeo vazio (1,0 s, 25 quadros, 800x600, 1,6 KB)');
    expect(gifs).toEqual([]);
    expect(await run('check_video', {}, context())).toMatchObject({ video: '.bento/gravacoes/video-1.webm', ok: false, empty: true });
  });

  it('vídeo com problema não vazio: GIF sai, com os avisos', async () => {
    facts = { ...GOOD, content: { width: 300, height: 200 } };
    const result = await run('finish_recording', { title: 'Login', size: { width: 800, height: 600 } }, context());
    expect(result).toMatchObject({ frames: 4, warnings: [expect.stringContaining('A página ocupa só')] });
    expect(await run('check_video', { size: { width: 800, height: 600 } }, context())).toMatchObject({ ok: false, empty: false, summary: '4,0 s, 100 quadros, 800x600, 87,9 KB' });
  });

  it('sem conferência ligada: finish_recording segue como antes; check_video explica', async () => {
    facts = GOOD;
    expect(await run('finish_recording', { title: 'Login' }, context({ inspect: false }))).not.toHaveProperty('warnings');
    await expect(run('check_video', {}, context({ inspect: false }))).rejects.toThrow('indisponível');
  });
});

describe('browser_here', () => {
  const base = { port: 39301, url: 'about:blank', pages: 1, mcpPorts: [39301], backgroundPorts: [] };

  it('tudo no lugar: sem avisos', async () => {
    const tool = BROWSER_CONTROL_TOOLS.find((item) => item.name === 'browser_here')!;
    expect(JSON.parse(await tool.run({}, context({ page })))).toMatchObject({ ok: true, port: 39301, warnings: [] });
  });

  it('avisa quando o bento-browser chama o navegador de outra aba', () => {
    expect(browserHereWarnings({ ...base, mcpPorts: [39341] })[0]).toContain('porta 39341');
  });

  it('avisa sem bento-browser ligado e com sessões em segundo plano', () => {
    const warnings = browserHereWarnings({ ...base, mcpPorts: [], backgroundPorts: [39341] });
    expect(warnings).toHaveLength(2);
    expect(warnings[1]).toContain('segundo plano');
  });

  it('scroll_page aceita um só destino', async () => {
    const tool = BROWSER_CONTROL_TOOLS.find((item) => item.name === 'scroll_page')!;
    await expect(tool.run({ to: 'bottom', pixels: 10 }, context({ page }))).rejects.toThrow();
    expect(JSON.parse(await tool.run({ pixels: -300 }, context({ page })))).toMatchObject({ atBottom: true });
  });
});
