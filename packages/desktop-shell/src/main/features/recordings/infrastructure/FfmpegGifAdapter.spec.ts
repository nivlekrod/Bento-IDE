import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findTestFfmpeg, windowsPending } from '@bento/test-support';
import { FfmpegGifAdapter, findPlaywrightFfmpeg } from './FfmpegGifAdapter';
import { ensureRecordingsFolder } from './RecordingsFolder';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-rec-'));
afterAll(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('findPlaywrightFfmpeg', () => {
  it('escolhe a revisão mais nova que tem o binário; sem pasta, null', async () => {
    for (const revision of ['ffmpeg-1011', 'ffmpeg-1013', 'ffmpeg-1020']) {
      fs.mkdirSync(path.join(dir, 'pw', revision), { recursive: true });
    }
    fs.writeFileSync(path.join(dir, 'pw', 'ffmpeg-1011', 'ffmpeg-linux'), '');
    fs.writeFileSync(path.join(dir, 'pw', 'ffmpeg-1013', 'ffmpeg-linux'), '');
    expect(await findPlaywrightFfmpeg({ playwrightRoot: path.join(dir, 'pw'), ffmpeg: 'ffmpeg-linux' })).toBe(path.join(dir, 'pw', 'ffmpeg-1013', 'ffmpeg-linux'));
    expect(await findPlaywrightFfmpeg({ playwrightRoot: path.join(dir, 'nada'), ffmpeg: 'ffmpeg-linux' })).toBeNull();
  });
});

describe('ensureRecordingsFolder', () => {
  it('cria a pasta e o .gitignore que ignora a .bento inteira, sem sobrescrever', async () => {
    const workspace = path.join(dir, 'ws');
    fs.mkdirSync(workspace);
    expect(await ensureRecordingsFolder(workspace)).toBe(path.join(workspace, '.bento', 'gravacoes'));
    expect(fs.readFileSync(path.join(workspace, '.bento', '.gitignore'), 'utf8')).toBe('*\n');
    fs.writeFileSync(path.join(workspace, '.bento', '.gitignore'), 'meu\n');
    await ensureRecordingsFolder(workspace);
    expect(fs.readFileSync(path.join(workspace, '.bento', '.gitignore'), 'utf8')).toBe('meu\n');
  });
});

describe('FfmpegGifAdapter', () => {
  it('sem ffmpeg explica como instalar', async () => {
    await expect(new FfmpegGifAdapter(async () => null).fromVideo('a.webm', 'a.gif', { fps: 8, width: 640 })).rejects.toThrow('playwright install ffmpeg');
  });

  windowsPending('M5', 'ffmpeg falso é um script sh').it('vídeo inválido vira erro do ffmpeg, sem deixar pasta temporária', async () => {
    const fake = path.join(dir, 'ffmpeg-falso');
    fs.writeFileSync(fake, '#!/bin/sh\necho "Invalid data found" >&2\nexit 1\n', { mode: 0o755 });
    await expect(new FfmpegGifAdapter(async () => fake).fromVideo('x.webm', path.join(dir, 'x.gif'), { fps: 8, width: 640 })).rejects.toThrow('Invalid data');
  });
});

/** ffmpeg do Playwright de verdade: converte uma gravação curta em GIF. */
describe('FfmpegGifAdapter (ffmpeg real)', async () => {
  const ffmpeg = await findTestFfmpeg();
  it.skipIf(!ffmpeg)('webm → gif animado', async () => {
    // Amostra de 1,5 s gravada pelo bento-browser (96 px de largura).
    const video = path.join(__dirname, 'fixtures', 'amostra.webm');
    const output = path.join(dir, 'v.gif');
    const result = await new FfmpegGifAdapter(async () => ffmpeg).fromVideo(video, output, { fps: 6, width: 640 });
    expect(result.frames).toBeGreaterThan(1);
    expect(fs.readFileSync(output).subarray(0, 6).toString()).toBe('GIF89a');
  }, 60_000);
});
