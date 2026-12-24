import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { afterAll, describe, expect, it } from 'vitest';
import { windowsPending } from '@bento/test-support';
import { HeadlessBrowserProcess } from '../../browser-preview/infrastructure/HeadlessBrowserProcess';
import { findChromiumBinary } from '../../browser-preview/infrastructure/ChromiumLocator';
import { judgeVideo } from '../../ide-mcp/application/tools/videoChecks';
import { findPlaywrightFfmpeg } from './FfmpegGifAdapter';
import { FfmpegVideoProbeAdapter, parseFfmpegInfo } from './FfmpegVideoProbeAdapter';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-probe-'));
afterAll(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

// Saídas reais do ffmpeg do Playwright (revisão 1013).
const HEADER = `Input #0, matroska,webm, from 'v.webm':
  Metadata:
    ENCODER         : Lavf61.1.100
  Duration: 00:00:01.00, start: 0.000000, bitrate: 11 kb/s
  Stream #0:0(eng): Video: vp9 (libvpx-vp9) (Profile 1), yuv444p(tv, progressive), 800x450, SAR 1:1 DAR 16:9, 25 fps, 25 tbr, 1k tbn (default)
At least one output file must be specified`;
const VERBOSE = `  Stream #0:0(eng): Video: vp9 (libvpx-vp9) (Profile 0), 1 reference frame, yuv420p(tv, progressive, center), 96x72, SAR 1:1 DAR 4:3, 6 fps, 6 tbr, 1k tbn (default)
[in#0/matroska,webm @ 0x132e5dc0]   Input stream #0:0 (video): 9 packets read (720 bytes); 9 frames decoded; 0 decode errors;`;

describe('parseFfmpegInfo', () => {
  it('duração, resolução e quadros decodificados', () => {
    expect(parseFfmpegInfo(HEADER)).toEqual({ seconds: 1, width: 800, height: 450, frames: null });
    expect(parseFfmpegInfo(VERBOSE)).toEqual({ seconds: null, width: 96, height: 72, frames: 9 });
    expect(parseFfmpegInfo('Duration: 01:02:03.50,')).toMatchObject({ seconds: 3723.5 });
    expect(parseFfmpegInfo('lixo')).toEqual({ seconds: null, width: null, height: null, frames: null });
  });
});

describe('FfmpegVideoProbeAdapter', () => {
  it('sem ffmpeg explica como instalar', async () => {
    await expect(new FfmpegVideoProbeAdapter(async () => null).inspect('a.webm')).rejects.toThrow('playwright install ffmpeg');
  });

  windowsPending('M5', 'ffmpeg falso é um script sh').it('arquivo que não é vídeo: erro claro', async () => {
    const fake = path.join(dir, 'ffmpeg-falso');
    fs.writeFileSync(fake, '#!/bin/sh\necho "Invalid data found" >&2\nexit 1\n', { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'x.webm'), 'x');
    await expect(new FfmpegVideoProbeAdapter(async () => fake).inspect(path.join(dir, 'x.webm'))).rejects.toThrow('não reconheceu');
  });
});

const ffmpeg = await findPlaywrightFfmpeg();
const binary = await findChromiumBinary();

/** Vídeos gravados de verdade pelo Playwright (como o browser_start_video faz) e conferidos pelo ffmpeg dele. */
describe.skipIf(!ffmpeg || !binary)('FfmpegVideoProbeAdapter (gravações reais)', () => {
  const probe = new FfmpegVideoProbeAdapter();
  const ANIMATED = '<body style="background:#fff;font:40px sans-serif"><h1 id="h">0</h1><script>let i = 0; setInterval(() => { h.textContent = i++; }, 50);</script>';

  async function record(options: { viewport: { width: number; height: number }; size: { width: number; height: number }; ms: number }): Promise<string> {
    const chrome = new HeadlessBrowserProcess({ binary: binary ?? '', port: 0, profileDir: fs.mkdtempSync(path.join(dir, 'profile-')) });
    const endpoint = (await chrome.start(() => undefined)).httpUrl;
    try {
      const browser = await chromium.connectOverCDP(endpoint);
      const context = await browser.newContext({ viewport: options.viewport, recordVideo: { dir, size: options.size } });
      const page = await context.newPage();
      if (options.ms > 0) {
        await page.setContent(ANIMATED);
        await page.waitForTimeout(options.ms);
      }
      await context.close();
      const video = await page.video()!.path();
      await browser.close();
      return video;
    } finally {
      await chrome.stop();
    }
  }

  it('gravação boa: duração, quadros, imagem muda, página ocupa tudo; sem aviso', async () => {
    const facts = await probe.inspect(await record({ viewport: { width: 640, height: 400 }, size: { width: 640, height: 400 }, ms: 2500 }));
    expect(facts).toMatchObject({ width: 640, height: 400, content: { width: 640, height: 400 } });
    expect(facts.seconds).toBeGreaterThan(2);
    expect(facts.distinct).toBeGreaterThan(2);
    expect(judgeVideo(facts, { width: 640, height: 400 })).toEqual({ empty: false, warnings: [] });
  }, 60_000);

  it('gravação vazia (parada logo): 1 s, vira vazio', async () => {
    const facts = await probe.inspect(await record({ viewport: { width: 640, height: 400 }, size: { width: 640, height: 400 }, ms: 0 }));
    expect(facts.seconds).toBeLessThan(1.5);
    expect(facts.distinct).toBe(1);
    expect(judgeVideo(facts).empty).toBe(true);
  }, 60_000);

  it('janela menor que o vídeo: página no canto, resto cinza, vira aviso', async () => {
    const facts = await probe.inspect(await record({ viewport: { width: 300, height: 200 }, size: { width: 800, height: 600 }, ms: 2000 }));
    expect(facts).toMatchObject({ width: 800, height: 600 });
    expect(facts.content?.width).toBeGreaterThan(280);
    expect(facts.content?.width).toBeLessThan(330);
    expect(facts.content?.height).toBeLessThan(230);
    expect(judgeVideo(facts).warnings).toEqual([expect.stringContaining('A página ocupa só')]);
  }, 60_000);

  it('amostra curta do repositório (96 px): lida rápido', async () => {
    const started = Date.now();
    const facts = await probe.inspect(path.join(__dirname, 'fixtures', 'amostra.webm'));
    expect(facts).toMatchObject({ seconds: 1.5, width: 96, height: 72, frames: 9, bytes: 1282 });
    expect(Date.now() - started).toBeLessThan(5_000);
  }, 30_000);
});
