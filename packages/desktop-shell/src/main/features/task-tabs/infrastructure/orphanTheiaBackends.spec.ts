import { describe, expect, it } from 'vitest';
import { isBentoTheiaBackend, orphanTheiaGroups, parsePs, reapOrphanTheiaBackends } from './orphanTheiaBackends';

const MOUNT = '/tmp/.mount_Bento-JExbdf';
const BACKEND = `${MOUNT}/bento-ide ${MOUNT}/resources/theia/lib/backend/main.js --hostname=127.0.0.1 --port=34687 --plugins=local-dir:${MOUNT}/resources/theia/plugins`;
const DEV_DIR = '/home/x/copacabana/packages/ide-workbench/app-browser';
const FILTER = { ownTheiaDir: DEV_DIR, keepPids: [] };

function ps(rows: ReadonlyArray<[number, number, number, string]>): string {
  return rows.map(([pid, ppid, pgid, args]) => `${String(pid).padStart(7)} ${String(ppid).padStart(7)} ${String(pgid).padStart(7)} ${args}`).join('\n');
}

describe('isBentoTheiaBackend: só o backend do Theia do Bento (R78)', () => {
  it('casa o backend do AppImage do Bento e o do Theia deste Bento em dev', () => {
    expect(isBentoTheiaBackend(BACKEND, DEV_DIR)).toBe(true);
    expect(isBentoTheiaBackend(`node ${DEV_DIR}/src-gen/backend/main.js --hostname=127.0.0.1 --port=4100 --plugins=local-dir:${DEV_DIR}/plugins`, DEV_DIR)).toBe(true);
  });

  it('nunca casa outro processo', () => {
    const others = [
      // Outro app com Theia, outro AppImage, outro checkout do Bento.
      '/opt/theia-ide/theia /opt/theia-ide/resources/app/lib/backend/main.js --hostname=127.0.0.1 --port=3000',
      '/tmp/.mount_Other-abc/app /tmp/.mount_Other-abc/resources/theia/lib/backend/main.js --hostname=127.0.0.1 --port=3000',
      `node /home/y/outro/app-browser/src-gen/backend/main.js --hostname=127.0.0.1 --port=4100`,
      // Runtime fora da montagem, sem 127.0.0.1, sem porta, ipc-bootstrap e plugin-host (vão com o grupo).
      `/usr/bin/node ${MOUNT}/resources/theia/lib/backend/main.js --hostname=127.0.0.1 --port=1`,
      `${MOUNT}/bento-ide ${MOUNT}/resources/theia/lib/backend/main.js --hostname=0.0.0.0 --port=1`,
      `${MOUNT}/bento-ide ${MOUNT}/resources/theia/lib/backend/main.js --hostname=127.0.0.1`,
      `${MOUNT}/bento-ide ${MOUNT}/resources/theia/lib/backend/ipc-bootstrap --watchOptions={}`,
      `${MOUNT}/bento-ide ${MOUNT}/resources/theia/lib/backend/plugin-host`,
      `${MOUNT}/bento-ide --type=renderer`,
      'vim /tmp/.mount_Bento-x/resources/theia/lib/backend/main.js --hostname=127.0.0.1 --port=1',
      'bash -c sleep 100 --hostname=127.0.0.1 --port=1'
    ];
    for (const args of others) {
      expect(isBentoTheiaBackend(args, DEV_DIR), args).toBe(false);
    }
  });
});

describe('orphanTheiaGroups', () => {
  it('pega só o backend do Bento órfão (PPID 1 ou systemd --user), líder do grupo e que não é o atual', () => {
    const output = ps([
      [1, 0, 1, '/sbin/init splash'],
      [900, 1, 900, '/usr/lib/systemd/systemd --user'],
      [4142632, 1, 4142632, BACKEND],
      [4142711, 4142632, 4142632, `${MOUNT}/bento-ide ${MOUNT}/resources/theia/lib/backend/ipc-bootstrap --watchOptions={}`],
      [5000, 900, 5000, BACKEND.replace('34687', '41000')],
      // Backend de um Bento vivo (pai é o app): fica.
      [6000, 5999, 6000, BACKEND.replace('34687', '39413')],
      [5999, 900, 5999, `${MOUNT}/bento-ide`],
      // Órfão mas não líder do grupo, e o backend que este Bento guarda: ficam.
      [7000, 1, 6999, BACKEND.replace('34687', '42000')],
      [8000, 1, 8000, BACKEND.replace('34687', '43000')],
      // Outro programa órfão: fica.
      [9000, 1, 9000, 'sleep 1000']
    ]);
    expect(orphanTheiaGroups(output, { ownTheiaDir: DEV_DIR, keepPids: [8000] })).toEqual([4142632, 5000]);
  });

  it('lê a saída do ps com espaços à esquerda e ignora linha estranha', () => {
    expect(parsePs(`   12    1   12 a b c\nlixo\n`)).toEqual([{ pid: 12, ppid: 1, pgid: 12, args: 'a b c' }]);
  });
});

describe('reapOrphanTheiaBackends', () => {
  it('uma leitura do ps e um SIGKILL por grupo órfão; devolve quantos', async () => {
    let reads = 0;
    const killed: number[] = [];
    const count = await reapOrphanTheiaBackends({
      ...FILTER,
      listProcesses: () => {
        reads += 1;
        return Promise.resolve(ps([[4142632, 1, 4142632, BACKEND], [9000, 1, 9000, 'sleep 1000']]));
      },
      killGroup: (pgid) => killed.push(pgid)
    });
    expect({ count, reads, killed }).toEqual({ count: 1, reads: 1, killed: [4142632] });
  });

  it('sem órfão não mata nada', async () => {
    const killed: number[] = [];
    const count = await reapOrphanTheiaBackends({ ...FILTER, listProcesses: () => Promise.resolve(ps([[9000, 1, 9000, 'sleep 1000']])), killGroup: (pgid) => killed.push(pgid) });
    expect({ count, killed }).toEqual({ count: 0, killed: [] });
  });
});
