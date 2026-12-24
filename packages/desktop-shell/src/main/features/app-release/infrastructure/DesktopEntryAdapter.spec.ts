import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { linuxOnly } from '@bento/test-support';
import { DesktopEntryAdapter } from './DesktopEntryAdapter';

const dirs: string[] = [];

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-desktop-'));
  dirs.push(root);
  const appDir = path.join(root, 'mount');
  // Como no AppImage: bento-ide.png na raiz é um link para o ícone dentro de usr/share/icons.
  const icon = path.join(appDir, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps', 'bento-ide.png');
  fs.mkdirSync(path.dirname(icon), { recursive: true });
  fs.writeFileSync(icon, 'png');
  fs.symlinkSync(path.relative(appDir, icon), path.join(appDir, 'bento-ide.png'));
  const homeDir = path.join(root, 'home');
  const entry = path.join(homeDir, '.local', 'share', 'applications', 'bento-ide.desktop');
  return { appDir, homeDir, entry };
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

linuxOnly('atalho .desktop do AppImage').describe('DesktopEntryAdapter', () => {
  it('cria o .desktop apontando para o AppImage e copia o ícone', async () => {
    const { appDir, homeDir, entry } = setup();
    const adapter = new DesktopEntryAdapter({ appImage: '/home/x/Applications/Bento IDE.AppImage', appDir, homeDir });
    expect(await adapter.sync()).toBe(true);
    const content = fs.readFileSync(entry, 'utf-8');
    expect(content).toContain('Exec="/home/x/Applications/Bento IDE.AppImage" %U');
    expect(content).toContain('Name=Bento IDE');
    // Sem isso o menu mostra a janela aberta como outro app ("unknown").
    expect(content).toContain('StartupWMClass=@bento/desktop-shell');
    const icon = path.join(homeDir, '.local', 'share', 'icons', 'bento-ide.png');
    expect(content).toContain(`Icon=${icon}`);
    expect(fs.readFileSync(icon, 'utf-8')).toBe('png');
  });

  it('não reescreve se nada mudou, e atualiza se o AppImage foi movido', async () => {
    const { appDir, homeDir, entry } = setup();
    expect(await new DesktopEntryAdapter({ appImage: '/a/Bento-IDE.AppImage', appDir, homeDir }).sync()).toBe(true);
    expect(await new DesktopEntryAdapter({ appImage: '/a/Bento-IDE.AppImage', appDir, homeDir }).sync()).toBe(false);
    expect(await new DesktopEntryAdapter({ appImage: '/b/Bento-IDE.AppImage', appDir, homeDir }).sync()).toBe(true);
    expect(fs.readFileSync(entry, 'utf-8')).toContain('Exec="/b/Bento-IDE.AppImage" %U');
  });

  it('versão nova com outro ícone troca o ícone instalado', async () => {
    const { appDir, homeDir } = setup();
    const adapter = new DesktopEntryAdapter({ appImage: '/a/Bento-IDE.AppImage', appDir, homeDir });
    await adapter.sync();
    fs.writeFileSync(path.join(appDir, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps', 'bento-ide.png'), 'png2');
    expect(await adapter.sync()).toBe(true);
    const icon = path.join(homeDir, '.local', 'share', 'icons', 'bento-ide.png');
    expect(fs.readFileSync(icon, 'utf-8')).toBe('png2');
  });
});
