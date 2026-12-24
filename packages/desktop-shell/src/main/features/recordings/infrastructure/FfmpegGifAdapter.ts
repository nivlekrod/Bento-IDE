import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { applyPalette, GIFEncoder, quantize } from 'gifenc';
import { PNG } from 'pngjs';
import { type BrowserPlaces } from '../../../shared/browserPlaces';

const execFileAsync = promisify(execFile);
const MAX_FRAMES = 900;

export interface GifOptions {
  readonly fps: number;
  /** Largura máxima; vídeo menor não é ampliado. */
  readonly width: number;
}

export interface GifResult {
  readonly frames: number;
  readonly bytes: number;
}

/** ffmpeg que o Playwright baixa para gravar vídeo (`ffmpeg-<rev>`), o mais novo. */
export async function findPlaywrightFfmpeg(places: Pick<BrowserPlaces, 'playwrightRoot' | 'ffmpeg'>): Promise<string | null> {
  const entries = await fs.readdir(places.playwrightRoot).catch(() => [] as string[]);
  const revisions = entries
    .filter((name) => /^ffmpeg-\d+$/.test(name))
    .sort((left, right) => Number(right.slice(7)) - Number(left.slice(7)));
  for (const revision of revisions) {
    const binary = path.join(places.playwrightRoot, revision, places.ffmpeg);
    if (await fs.access(binary).then(() => true, () => false)) {
      return binary;
    }
  }
  return null;
}

/**
 * Vídeo da gravação (`.webm` do bento-browser) → GIF. O ffmpeg do Playwright não gera GIF, só PNG:
 * ele tira os quadros numa pasta temporária e o `gifenc` monta o GIF com paleta por quadro.
 */
export class FfmpegGifAdapter {
  public constructor(private readonly ffmpeg: () => Promise<string | null>) {}

  public async fromVideo(video: string, output: string, options: GifOptions): Promise<GifResult> {
    const binary = await this.ffmpeg();
    if (!binary) {
      throw new Error('ffmpeg do Playwright não encontrado; rode "npx playwright install ffmpeg".');
    }
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bento-gif-'));
    try {
      await execFileAsync(
        binary,
        ['-v', 'error', '-y', '-i', video, '-r', String(options.fps), '-vf', `scale=min(${options.width}\\,iw):-2`, path.join(workDir, 'f-%05d.png')],
        { timeout: 300_000, windowsHide: true }
      ).catch((error: unknown) => {
        const stderr = (error as { stderr?: unknown }).stderr;
        throw new Error(`ffmpeg não leu o vídeo${typeof stderr === 'string' && stderr.trim() ? `: ${stderr.trim().split('\n')[0] ?? ''}` : '.'}`);
      });
      const frames = (await fs.readdir(workDir)).filter((name) => name.endsWith('.png')).sort();
      if (frames.length === 0) {
        throw new Error('O vídeo não tem quadros.');
      }
      if (frames.length > MAX_FRAMES) {
        throw new Error(`Vídeo longo demais para GIF (${frames.length} quadros); use fps menor.`);
      }
      const bytes = await this.encode(frames.map((name) => path.join(workDir, name)), output, options.fps);
      return { frames: frames.length, bytes };
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
  }

  private async encode(files: ReadonlyArray<string>, output: string, fps: number): Promise<number> {
    const gif = GIFEncoder();
    const delay = Math.round(1000 / fps);
    for (const file of files) {
      const png = PNG.sync.read(await fs.readFile(file));
      const rgba = new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength);
      const palette = quantize(rgba, 256);
      gif.writeFrame(applyPalette(rgba, palette), png.width, png.height, { palette, delay });
    }
    gif.finish();
    const bytes = gif.bytes();
    await fs.writeFile(output, bytes);
    return bytes.byteLength;
  }
}
