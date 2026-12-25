import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { expectMode, holdFile, windowsOnly } from '@bento/test-support';
import { DEFAULT_TOOLS_SETTINGS } from '@bento/core-domain';
import { JsonFileToolsSettingsRepository } from './JsonFileToolsSettingsRepository';

const roots: string[] = [];

function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-tools-'));
  roots.push(root);
  const file = path.join(root, 'bento', 'tools-settings.json');
  return { repo: new JsonFileToolsSettingsRepository(file), file };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
});

describe('JsonFileToolsSettingsRepository', () => {
  it('sem arquivo: devolve os padrões', async () => {
    const { repo } = makeRepo();
    expect(await repo.read()).toEqual(DEFAULT_TOOLS_SETTINGS);
  });

  it('grava só o campo pedido, em arquivo 0600, e a próxima leitura já vê', async () => {
    const { repo, file } = makeRepo();
    const saved = await repo.update({ browserEnabled: false });
    expect(saved).toEqual({ ...DEFAULT_TOOLS_SETTINGS, browserEnabled: false });
    expect(await repo.read()).toEqual(saved);
    expectMode(file, 0o600);
  });

  it('campo ausente volta ao padrão', async () => {
    const { repo, file } = makeRepo();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ version: 1, blockCompetingBrowsers: false }));
    expect(await repo.read()).toEqual({ ...DEFAULT_TOOLS_SETTINGS, blockCompetingBrowsers: false });
  });

  it('arquivo inválido: read avisa, readOrDefault usa o padrão', async () => {
    const { repo, file } = makeRepo();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{ quebrado');
    await expect(repo.read()).rejects.toThrow('tools-settings.json');
    expect(await repo.readOrDefault()).toEqual(DEFAULT_TOOLS_SETTINGS);
    expect(await repo.update({ browserEnabled: false })).toEqual({ ...DEFAULT_TOOLS_SETTINGS, browserEnabled: false });
  });

  windowsOnly('arquivo aberto por outro programa').it('arquivo preso não vale como inválido: mudar um ajuste espera, e nunca zera os outros', async () => {
    const { repo, file } = makeRepo();
    await repo.update({ hotRelease: !DEFAULT_TOOLS_SETTINGS.hotRelease });
    await holdFile(file, 250, 'everything');
    const saved = await repo.update({ browserEnabled: false });
    expect(saved).toEqual({ ...DEFAULT_TOOLS_SETTINGS, hotRelease: !DEFAULT_TOOLS_SETTINGS.hotRelease, browserEnabled: false });
    const holder = await holdFile(file, 60_000, 'everything');
    await expect(repo.update({ browserEnabled: true })).rejects.toThrow('EBUSY');
    await holder.release();
    expect(await repo.read()).toEqual(saved);
  }, 30_000);
});
