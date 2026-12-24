import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';

/** Quadros de amostra por vídeo e a largura deles (só para comparar, não para ver). */
const SAMPLES = 8;
const SAMPLE_WIDTH = 160;
/** Cinza com que o Playwright completa o vídeo quando a página é menor que ele (`pad=…:gray`). */
const PAD_GRAY = 127;
const GRAY_TOLERANCE = 5;
/** Dois quadros são diferentes se ao menos `CHANGED_PIXELS` pixels mudam mais que `PIXEL_DIFF` num canal. */
const PIXEL_DIFF = 24;
const CHANGED_PIXELS = 4;

export interface FfmpegInfo {
  readonly seconds: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly frames: number | null;
}

/** O que o vídeo tem de fato (sem julgamento: quem decide é a ferramenta). */
export interface VideoFacts extends FfmpegInfo {
  readonly bytes: number;
  readonly samples: number;
  /** Amostras diferentes entre si (1 = imagem parada o vídeo inteiro). */
  readonly distinct: number;
  /** Área com imagem da página (o resto é o cinza do Playwright), em px do vídeo; null = tudo cinza. */
  readonly content: { readonly width: number; readonly height: number } | null;
}

/** Lê duração, resolução e quadros decodificados do stderr do `ffmpeg -i` (o mínimo do Playwright não tem ffprobe). */
export function parseFfmpegInfo(stderr: string): FfmpegInfo {
  const duration = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const size = /Stream #\d+:\d+.*?: Video: .*?, (\d{2,5})x(\d{2,5})/.exec(stderr);
  const frames = /(\d+) frames decoded/.exec(stderr);
  return {
    seconds: duration ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]) : null,
    width: size ? Number(size[1]) : null,
    height: size ? Number(size[2]) : null,
    frames: frames ? Number(frames[1]) : null
  };
}

function runFfmpeg(binary: string, args: ReadonlyArray<string>): Promise<string> {
  return new Promise((resolve) => {
    // `ffmpeg -i` sem saída termina com erro de propósito: o que interessa é o stderr.
    execFile(binary, ['-hide_banner', '-nostdin', ...args], { timeout: 60_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (_error, _out, stderr) => resolve(String(stderr)));
  });
}

function isPadGray(data: Buffer, offset: number): boolean {
  const [r = 0, g = 0, b = 0] = [data[offset], data[offset + 1], data[offset + 2]];
  return Math.abs(r - PAD_GRAY) <= GRAY_TOLERANCE && Math.abs(g - PAD_GRAY) <= GRAY_TOLERANCE && Math.abs(b - PAD_GRAY) <= GRAY_TOLERANCE;
}

/** Canto superior esquerdo com imagem (fora do cinza), em px da amostra; null = só cinza. */
function contentBox(png: PNG): { width: number; height: number } | null {
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      if (!isPadGray(png.data, (y * png.width + x) * 4)) {
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    }
  }
  return right < 0 ? null : { width: right + 1, height: bottom + 1 };
}

/** Mudança pequena (um contador) conta; ruído de compressão não. */
function sameFrame(left: PNG, right: PNG): boolean {
  if (left.data.length !== right.data.length) {
    return false;
  }
  let changed = 0;
  for (let index = 0; index < left.data.length && changed < CHANGED_PIXELS; index += 4) {
    const delta = Math.max(...[0, 1, 2].map((channel) => Math.abs((left.data[index + channel] ?? 0) - (right.data[index + channel] ?? 0))));
    changed += delta > PIXEL_DIFF ? 1 : 0;
  }
  return changed < CHANGED_PIXELS;
}

function countDistinct(frames: ReadonlyArray<PNG>): number {
  const kept: PNG[] = [];
  for (const frame of frames) {
    if (!kept.some((seen) => sameFrame(seen, frame))) {
      kept.push(frame);
    }
  }
  return kept.length;
}

const median = (values: ReadonlyArray<number>) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Área com imagem na maioria das amostras (mediana: um quadro de transição não decide), em px do vídeo. */
function typicalContent(frames: ReadonlyArray<PNG>, info: FfmpegInfo): VideoFacts['content'] {
  const boxes = frames.map(contentBox).filter((box): box is { width: number; height: number } => box !== null);
  const [first] = frames;
  if (!first || boxes.length === 0) {
    return null;
  }
  const scale = (info.width ?? first.width) / first.width;
  const width = Math.min(info.width ?? Number.MAX_SAFE_INTEGER, Math.round(median(boxes.map((box) => box.width)) * scale));
  const height = Math.min(info.height ?? Number.MAX_SAFE_INTEGER, Math.round(median(boxes.map((box) => box.height)) * scale));
  return { width, height };
}

/**
 * Confere um vídeo gravado com o ffmpeg mínimo do Playwright: uma chamada lê duração e resolução, outra
 * decodifica tudo (conta os quadros) e tira ~8 amostras pequenas em PNG para ver se a imagem muda e
 * quanto do vídeo é página e quanto é o cinza de preenchimento.
 */
export class FfmpegVideoProbeAdapter {
  public constructor(private readonly ffmpeg: () => Promise<string | null>) {}

  public async inspect(video: string): Promise<VideoFacts> {
    const binary = await this.ffmpeg();
    if (!binary) {
      throw new Error('ffmpeg do Playwright não encontrado; rode "npx playwright install ffmpeg".');
    }
    const bytes = (await fs.stat(video)).size;
    const header = parseFfmpegInfo(await runFfmpeg(binary, ['-i', video]));
    if (header.seconds === null && header.width === null) {
      throw new Error('O ffmpeg não reconheceu o arquivo como vídeo.');
    }
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-video-'));
    try {
      const rate = Math.min(4, Math.max(0.05, SAMPLES / Math.max(header.seconds ?? 1, 0.25)));
      const stderr = await runFfmpeg(binary, ['-v', 'verbose', '-i', video, '-map', '0:v:0', '-r', rate.toFixed(3), '-vf', `scale=${SAMPLE_WIDTH}:-2`, path.join(workDir, 's-%03d.png')]);
      const names = (await fs.readdir(workDir)).filter((name) => name.endsWith('.png')).sort();
      const frames = await Promise.all(names.map(async (name) => PNG.sync.read(await fs.readFile(path.join(workDir, name)))));
      const info = { ...header, frames: parseFfmpegInfo(stderr).frames };
      return { ...info, bytes, samples: frames.length, distinct: countDistinct(frames), content: typicalContent(frames, info) };
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
  }
}
