import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectMode } from '@bento/test-support';
import { ToolUsageLog } from './ToolUsageLog';

describe('ToolUsageLog', () => {
  it('conta chamadas e sequências por aba, grava 0600 e continua de onde parou', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-usage-'));
    const file = path.join(dir, 'tool-usage.json');
    let now = 0;
    const log = new ToolUsageLog(file, () => now);
    log.record('t1', 'get_workspace_context');
    log.record('t2', 'open_local_app');
    log.record('t1', 'apply_edit');
    now = 500_000;
    log.record('t1', 'check_edit');
    await log.flush();
    expect(await log.snapshot()).toEqual({
      calls: { get_workspace_context: 1, open_local_app: 1, apply_edit: 1, check_edit: 1 },
      sequences: { 'get_workspace_context > apply_edit': 1 }
    });
    expectMode(file, 0o600);
    const again = new ToolUsageLog(file);
    again.record('t1', 'apply_edit');
    expect((await again.snapshot()).calls['apply_edit']).toBe(2);
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});
