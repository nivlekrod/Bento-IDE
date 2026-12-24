import path from 'node:path';
import { type BrowserPlaces } from '../shared/browserPlaces';

type Env = Readonly<Record<string, string | undefined>>;

function linuxPlaces(home: string): Omit<BrowserPlaces, 'chosen'> {
  return {
    playwrightRoot: path.posix.join(home, '.cache', 'ms-playwright'),
    chromium: ['chrome-linux64/chrome', 'chrome-linux/chrome'],
    ffmpeg: 'ffmpeg-linux',
    installed: []
  };
}

/** Chrome antes do Edge, cada um na máquina toda e depois só para o usuário. O Edge já vem no Windows. */
function windowsPlaces(env: Env, home: string): Omit<BrowserPlaces, 'chosen'> {
  const local = env['LOCALAPPDATA'] || path.win32.join(home, 'AppData', 'Local');
  const bases = [env['ProgramFiles'], env['ProgramFiles(x86)'], local].filter((base): base is string => Boolean(base));
  const programs = [['Google', 'Chrome', 'Application', 'chrome.exe'], ['Microsoft', 'Edge', 'Application', 'msedge.exe']];
  return {
    playwrightRoot: path.win32.join(local, 'ms-playwright'),
    chromium: ['chrome-win64\\chrome.exe', 'chrome-win\\chrome.exe'],
    ffmpeg: 'ffmpeg-win64.exe',
    installed: programs.flatMap((parts) => bases.map((base) => path.win32.join(base, ...parts)))
  };
}

export function browserPlacesFor(platform: NodeJS.Platform, env: Env, home: string): BrowserPlaces {
  const places = platform === 'win32' ? windowsPlaces(env, home) : linuxPlaces(home);
  return { ...places, chosen: env['BENTO_BROWSER_PATH'] || null, playwrightRoot: env['PLAYWRIGHT_BROWSERS_PATH'] || places.playwrightRoot };
}
