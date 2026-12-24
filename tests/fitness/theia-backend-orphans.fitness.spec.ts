import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isBentoTheiaBackend, orphanTheiaGroups } from '../../packages/desktop-shell/src/main/features/task-tabs/infrastructure/orphanTheiaBackends';
import { REPO_ROOT } from './fitness-helpers';

const INFRA = 'packages/desktop-shell/src/main/features/task-tabs/infrastructure';
const REAPER = `${INFRA}/orphanTheiaBackends.ts`;
const MANAGER = `${INFRA}/TheiaBackendProcessManager.ts`;
const WARMUP = 'packages/desktop-shell/src/main/bootstrap/buildTheiaWarmup.ts';

const read = (rel: string): string => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
const MOUNT = '/tmp/.mount_Bento-abc123';
const OWN = '/repo/packages/ide-workbench/app-browser';

describe('FF-79: backend do Theia nunca fica órfão e o reaper só toca no do Bento (R78)', () => {
  it('o filtro só casa o backend do Theia do Bento: montagem do AppImage do Bento (runtime e entrada) ou o Theia deste Bento', () => {
    expect(isBentoTheiaBackend(`${MOUNT}/bento-ide ${MOUNT}/resources/theia/lib/backend/main.js --hostname=127.0.0.1 --port=1`, OWN)).toBe(true);
    const notBento = [
      `${MOUNT}/bento-ide ${MOUNT}/resources/theia/lib/backend/ipc-bootstrap --hostname=127.0.0.1 --port=1`,
      `/usr/bin/node ${MOUNT}/resources/theia/lib/backend/main.js --hostname=127.0.0.1 --port=1`,
      '/tmp/.mount_Code-x/code /tmp/.mount_Code-x/resources/theia/lib/backend/main.js --hostname=127.0.0.1 --port=1',
      '/opt/theia/theia /opt/theia/resources/app/lib/backend/main.js --hostname=127.0.0.1 --port=1',
      `node /outro/app-browser/src-gen/backend/main.js --hostname=127.0.0.1 --port=1`,
      `${MOUNT}/bento-ide ${MOUNT}/resources/theia/lib/backend/main.js --port=1`,
      'sleep 1000'
    ];
    notBento.forEach((args) => expect(isBentoTheiaBackend(args, OWN), args).toBe(false));
  });

  it('só órfão (pai morto), líder do grupo, e nunca o backend atual nem o próprio Bento', () => {
    const backend = `${MOUNT}/bento-ide ${MOUNT}/resources/theia/lib/backend/main.js --hostname=127.0.0.1 --port=1`;
    const ps = [`10 1 10 ${backend}`, `20 19 20 ${backend}`, `19 1 19 ${MOUNT}/bento-ide`, `30 1 29 ${backend}`, `40 1 40 ${backend}`, `${process.pid} 1 ${process.pid} ${backend}`].join('\n');
    expect(orphanTheiaGroups(ps, { ownTheiaDir: OWN, keepPids: [40] })).toEqual([10]);
  });

  it('o reaper lê o ps uma vez e só mata os grupos que o filtro devolveu', () => {
    const source = read(REAPER);
    expect(source.match(/execFile\(/g)).toHaveLength(1);
    expect(source).toContain("execFile('ps', ['-eo', 'pid=,ppid=,pgid=,args=']");
    expect(source).not.toMatch(/process\.kill\(/);
    expect(source).toMatch(/const groups = orphanTheiaGroups\(/);
    expect(source).toMatch(/groups\.forEach\(deps\.killGroup\)/);
  });

  it('o reaper roda na abertura, antes de subir o Theia, e loga quantos encerrou', () => {
    const warmup = read(WARMUP);
    expect(warmup).toMatch(/reapOrphanBackends\(theiaBackend, logger\)\.then\(/);
    expect(warmup.indexOf('reapOrphanBackends(theiaBackend, logger).then(')).toBeLessThan(warmup.indexOf('.ensureStarted()'));
    expect(warmup).toContain("event: 'theia.orphans_reaped'");
    expect(warmup).toContain('killGroup: systemProcessTrees.kill');
  });

  it('o gerenciador nunca perde a referência de um backend vivo nem sobe outro depois do stop()', () => {
    const manager = read(MANAGER);
    const stop = manager.slice(manager.indexOf('public stop()'), manager.indexOf('private async startInternal'));
    expect(stop).toContain('this.stopped = true;');
    expect(stop).toContain('killBackendTree(this.childProcess)');
    const start = manager.slice(manager.indexOf('private async startInternal'), manager.indexOf('private spawnBackend'));
    // stop() durante a escolha da porta: não sobe; backend que não respondeu sai com o grupo.
    expect(start.indexOf('if (this.stopped)')).toBeGreaterThan(start.indexOf('await pickTheiaPort'));
    expect(start.indexOf('if (this.stopped)')).toBeLessThan(start.indexOf('this.spawnBackend('));
    expect(start).toMatch(/catch \(error\) \{[\s\S]*killBackendTree\(child\)[\s\S]*throw error;/);
    const spawnBackend = manager.slice(manager.indexOf('private spawnBackend'));
    expect(spawnBackend.indexOf('killBackendTree(this.childProcess)')).toBeLessThan(spawnBackend.indexOf('spawn('));
    expect(spawnBackend).toContain('...this.processes.spawnOptions');
  });
});
