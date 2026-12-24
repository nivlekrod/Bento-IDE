import { describe, expect, it } from 'vitest';
import { commandLineRuns, ownersOf } from './ClaudeTaskOutputs';

const waiting = (command: string, shell: 'Bash' | 'PowerShell' = 'Bash') => ({ event: { command, shell } });

describe('dono de cada saída do Claude', () => {
  it('a linha do bash cita o comando: vale o primeiro à espera que casa', () => {
    const line = `"C:\\Program Files\\Git\\bin\\bash.exe" -c "source x && eval 'echo \\"it'\\"'\\"'s\\"' && pwd"`;
    expect(commandLineRuns(line, `echo "it's"`)).toBe(true);
    const same = [waiting('npm test'), waiting(`echo "it's"`), waiting(`echo "it's"`)];
    expect(ownersOf(line, same)).toEqual([same[1]]);
    expect(ownersOf(line, [waiting('npm test')])).toEqual([]);
  });

  it('a do PowerShell não cita: só se sabe quando há um só à espera nele', () => {
    const line = 'pwsh.exe -NoProfile -Command "$s = $env:CLAUDE_CODE_SHELL_LAUNCHER_SCRIPT; Invoke-Expression -Command $s"';
    const [bash, one, other] = [waiting('ls'), waiting('Get-Date', 'PowerShell'), waiting('npm test', 'PowerShell')];
    expect(ownersOf(line, [bash, one])).toEqual([one]);
    expect(ownersOf(line, [bash, one, other])).toHaveLength(2);
    expect(ownersOf(line, [bash])).toEqual([]);
  });
});
