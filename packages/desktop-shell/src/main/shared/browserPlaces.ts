/** Onde o navegador e o ffmpeg podem estar neste sistema. */
export interface BrowserPlaces {
  /** `BENTO_BROWSER_PATH`: só ele vale, mesmo que não exista. */
  readonly chosen: string | null;
  /** Pasta em que o Playwright guarda o que baixa (`chromium-<n>`, `ffmpeg-<n>`). */
  readonly playwrightRoot: string;
  /** Executáveis possíveis dentro de `chromium-<n>`, na ordem de preferência. */
  readonly chromium: ReadonlyArray<string>;
  /** Executável dentro de `ffmpeg-<n>`. */
  readonly ffmpeg: string;
  /** Navegadores instalados na máquina que servem quando o Playwright não baixou nenhum. */
  readonly installed: ReadonlyArray<string>;
}
