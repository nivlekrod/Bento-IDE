import { execFileSync } from 'node:child_process';
import { DEFAULT_TOOLS_SETTINGS, type SessionCommand } from '@bento/core-domain';
import { describe, expect, it } from 'vitest';
import { linuxOnly } from '@bento/test-support';
import { buildClaudeCommand } from './claudeCommand';
import { posixScript } from './posixSessionScript';

const run = (program: string, ...args: string[]) => ({ program, args });

describe('comando da sessão em sh (o texto que o tmux sempre recebeu)', () => {
  it('programa sozinho: aspas em tudo e, no fim, a sessão continua no shell da pessoa', () => {
    expect(posixScript({ kind: 'program', run: run('/usr/bin/claude', "d'água", '$HOME `x`') })).toBe(`'/usr/bin/claude' 'd'\\''água' '$HOME \`x\`'; exec "\${SHELL:-sh}" -l`);
  });

  it('com alternativa: só roda se a primeira falhar, com ou sem aviso antes', () => {
    const command = (notice: string | null): SessionCommand => ({ kind: 'program', run: run('claude', '--resume', 'id'), fallback: { run: run('claude'), notice } });
    expect(posixScript(command(null))).toBe(`'claude' '--resume' 'id' || 'claude'; exec "\${SHELL:-sh}" -l`);
    expect(posixScript(command('sumiu'))).toBe(`'claude' '--resume' 'id' || { printf '\\n%s\\n\\n' 'sumiu'; 'claude'; }; exec "\${SHELL:-sh}" -l`);
  });

  linuxOnly('o sh de verdade; o equivalente do Windows está no contrato das sessões').it('rodar de novo: o comando roda como está (aspas e $ intactos), com a pasta no topo e o código de saída no fim', () => {
    const command = `printf '%s\\n' "it's $HOME" && exit 3`;
    const out = execFileSync('/bin/sh', ['-c', posixScript({ kind: 'rerun', cwd: "/pasta d'ela", command, typedIn: 'claude' })], { encoding: 'utf8', env: { ...process.env, HOME: '/casa' } });
    expect(out).toContain("/pasta d'ela");
    expect(out).toContain("it's /casa");
    expect(out).toContain('● fim (código 3)');
  });

  it('roteiro pronto passa sem mudar', () => {
    expect(posixScript({ kind: 'posix', script: 'echo oi; exit 3' })).toBe('echo oi; exit 3');
  });
});

describe('comando do Claude como dados', () => {
  it('programa e argumentos separados, sem aspas nem sintaxe de shell', () => {
    const command = buildClaudeCommand('C:\\Program Files\\claude.exe', null, { ...DEFAULT_TOOLS_SETTINGS, blockCompetingBrowsers: false }, { resume: true, resumeId: 'r1', sessionId: 's1' });
    expect(command).toEqual({
      kind: 'program',
      run: run('C:\\Program Files\\claude.exe', '--resume', 'r1'),
      fallback: { run: run('C:\\Program Files\\claude.exe', '--session-id', 's1'), notice: 'A conversa anterior desta aba não foi encontrada; abrindo uma nova.' }
    });
  });

  it('Claude instalado pelo npm como script roda pelo Node, também na alternativa', () => {
    const command = buildClaudeCommand('C:\\npm\\cli.js', null, { ...DEFAULT_TOOLS_SETTINGS, blockCompetingBrowsers: false }, { resume: true });
    expect(command).toEqual({ kind: 'program', run: run('node', 'C:\\npm\\cli.js', '--continue'), fallback: { run: run('node', 'C:\\npm\\cli.js'), notice: null } });
  });
});
