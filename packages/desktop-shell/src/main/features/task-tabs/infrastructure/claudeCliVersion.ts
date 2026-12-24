import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { programCall } from '../../../shared/programCall';

/**
 * Versão mínima do Claude Code que o Bento usa por completo: regras de bloqueio por parâmetro
 * (2.1.352), `browser_wait_for` respeitado e reconexão do MCP HTTP depois de o Bento reiniciar
 * (2.1.353). Mais velha, o Bento segue funcionando, só sem as regras por parâmetro, e avisa (R55).
 */
export const MIN_CLAUDE_VERSION = '2.1.353';

/** `2.1.354 (Claude Code)` → `2.1.354`; null se não reconhecer. */
export function parseClaudeVersion(output: string): string | null {
  return /(\d+)\.(\d+)\.(\d+)/.exec(output)?.[0] ?? null;
}

/** `a` é mais velha que `b` (só x.y.z numérico). */
export function isOlderVersion(a: string, b: string): boolean {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) {
      return difference < 0;
    }
  }
  return false;
}

const cache = new Map<string, Promise<string | null>>();

/** `claude --version`, lembrada por binário e data do arquivo (atualizou, lê de novo). Falha → null. */
export async function readClaudeVersion(claudeBin: string): Promise<string | null> {
  const stamp = await fs.stat(claudeBin).then((stat) => stat.mtimeMs, () => 0);
  const key = `${claudeBin}:${stamp}`;
  if (!cache.has(key)) {
    cache.set(
      key,
      new Promise((resolve) => {
        const { program, args } = programCall(claudeBin, ['--version']);
        execFile(program, [...args], { timeout: 10_000, windowsHide: true }, (error, stdout) => resolve(error ? null : parseClaudeVersion(stdout)));
      })
    );
  }
  return cache.get(key) ?? null;
}

/** Como o launcher usa a versão: aplica as regras por parâmetro? Qual versão avisar como antiga? */
export function cliCapabilities(version: string | null): { readonly paramRules: boolean; readonly outdated: string | null } {
  if (version === null) {
    return { paramRules: false, outdated: null };
  }
  const old = isOlderVersion(version, MIN_CLAUDE_VERSION);
  return { paramRules: !old, outdated: old ? version : null };
}
