import { describe, expect, it } from 'vitest';
import { browserPlacesFor } from './browserPlaces';

const WINDOWS = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\João\\AppData\\Local' };

describe('browserPlacesFor', () => {
  it('Linux: só o que o Playwright baixou em ~/.cache', () => {
    expect(browserPlacesFor('linux', {}, '/home/ana')).toEqual({
      chosen: null,
      playwrightRoot: '/home/ana/.cache/ms-playwright',
      chromium: ['chrome-linux64/chrome', 'chrome-linux/chrome'],
      ffmpeg: 'ffmpeg-linux',
      installed: []
    });
  });

  it('Windows: o do Playwright em LOCALAPPDATA e, sem ele, Chrome antes do Edge', () => {
    const places = browserPlacesFor('win32', WINDOWS, 'C:\\Users\\João');
    expect(places).toMatchObject({ playwrightRoot: 'C:\\Users\\João\\AppData\\Local\\ms-playwright', chromium: ['chrome-win64\\chrome.exe', 'chrome-win\\chrome.exe'], ffmpeg: 'ffmpeg-win64.exe' });
    expect(places.installed).toEqual([
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Users\\João\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Users\\João\\AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe'
    ]);
  });

  it('nos dois: BENTO_BROWSER_PATH e PLAYWRIGHT_BROWSERS_PATH valem mais; sem LOCALAPPDATA, a pasta do usuário', () => {
    const env = { BENTO_BROWSER_PATH: '/opt/chrome', PLAYWRIGHT_BROWSERS_PATH: '/pw' };
    expect(browserPlacesFor('linux', env, '/home/ana')).toMatchObject({ chosen: '/opt/chrome', playwrightRoot: '/pw' });
    expect(browserPlacesFor('win32', env, 'C:\\Users\\Ana')).toMatchObject({ chosen: '/opt/chrome', playwrightRoot: '/pw' });
    expect(browserPlacesFor('win32', {}, 'C:\\Users\\Ana').playwrightRoot).toBe('C:\\Users\\Ana\\AppData\\Local\\ms-playwright');
  });
});
