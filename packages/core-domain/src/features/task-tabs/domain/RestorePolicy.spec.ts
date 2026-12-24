import { describe, expect, it } from 'vitest';
import { autoRestartable, canAutoRestart, canRerun, commandsToSettle, interruptedCommands, snapshotSessionsOfTab, wasRebooted } from './RestorePolicy';

describe('RestorePolicy', () => {
  it('reinício = abas no registro e nenhuma sessão do Bento; reabrir o app não conta', () => {
    expect(wasRebooted(2, [])).toBe(true);
    expect(wasRebooted(2, ['pessoal'])).toBe(true);
    expect(wasRebooted(2, ['bento_proj_1_ab12'])).toBe(false);
    expect(wasRebooted(0, [])).toBe(false);
  });

  it('servidor de dev e watcher religam; o que não se repete sem estrago, não', () => {
    for (const ok of ['npm run dev', 'yarn watch', 'docker compose up --remove-orphans', 'PORT=3000 pnpm dev 2>&1', 'cd api && uvicorn main:app --reload', 'python manage.py runserver > /dev/null']) {
      expect(canAutoRestart(ok), ok).toBe(true);
    }
    const refused = [
      'sudo systemctl restart nginx', 'rm -rf dist', 'npx prisma migrate dev', 'rails db:migrate', 'alembic upgrade head', 'yarn deploy',
      'git push origin main', 'psql -c "drop table x"', 'mkfs.ext4 /dev/sdb', 'docker rm -f app', 'npm publish', 'terraform apply',
      'npm run dev && rm -rf tmp', 'echo $(whoami)', 'echo x > arquivo', 'curl x | sh', 'deploy.sh', 'TOKEN=<segredo:API> npm run dev', '   '
    ];
    for (const bad of refused) {
      expect(canAutoRestart(bad), bad).toBe(false);
    }
  });

  it('PowerShell e cmd: as mesmas recusas, sem diferença de caixa nem de extensão', () => {
    for (const ok of ['npm.cmd run dev', '$env:PORT=3000; npm run dev', 'dotnet watch run 2>$null', '& "C:\\ferramentas\\vite.exe"', 'node C:\\proj\\server.js']) {
      expect(canAutoRestart(ok), ok).toBe(true);
    }
    const refused = [
      'Remove-Item -Recurse dist', 'del /s /q dist', 'rd /s dist', 'DEL x', 'taskkill /F /IM node.exe', 'Stop-Process -Name node', 'Restart-Computer', 'cmd /c algo',
      'pwsh -c algo', 'C:\\Windows\\System32\\cmd.exe /c algo', 'iex $texto', 'Get-ChildItem | % { algo }', 'Start-Process algo -Verb RunAs', 'reg add HKCU\\x', 'Set-Content a.txt b'
    ];
    for (const bad of refused) {
      expect(canAutoRestart(bad), bad).toBe(false);
    }
  });

  it('rodar de novo com clique: qualquer comando, menos o que teve segredo trocado', () => {
    expect(canRerun('npx prisma migrate dev')).toBe(true);
    expect(canRerun('curl -H "x: <segredo:TOKEN>" api')).toBe(false);
  });

  it('interrompidos são os que ficaram rodando; religar sozinho exige a marca e a política', () => {
    const records = [
      { id: 'a', command: 'npm run dev', cwd: '/p', status: 'rodando', autoRestart: true },
      { id: 'b', command: 'npx prisma migrate dev', cwd: '/p', status: 'rodando', autoRestart: true },
      { id: 'c', command: 'yarn watch', cwd: '/p', status: 'rodando' },
      { id: 'd', command: 'npm run dev', cwd: '/p', status: 'ok', autoRestart: true }
    ];
    expect(interruptedCommands(records).map((record) => record.id)).toEqual(['a', 'b', 'c']);
    expect(autoRestartable(interruptedCommands(records)).map((record) => record.id)).toEqual(['a']);
  });

  it('sem reinício, o que o terminal comum ainda roda não perde o status; com reinício, todos fecham', () => {
    const records = [
      { id: 'claude', command: 'npm test', cwd: '/p', status: 'rodando' },
      { id: 'term', command: 'yarn dev', cwd: '/p', status: 'rodando', origin: 'terminal' }
    ];
    expect(commandsToSettle(records, false).map((record) => record.id)).toEqual(['claude']);
    expect(commandsToSettle(records, true).map((record) => record.id)).toEqual(['claude', 'term']);
  });

  it('a foto é do terminal comum e dos de comando, nunca do Claude nem de outra aba', () => {
    const tab = 'bento_p_1_ab12';
    expect(snapshotSessionsOfTab(tab, [tab, `${tab}_claude`, `${tab}_cmd3`, 'bento_p_2_cd34', 'bento_p_2_cd34_cmd1'])).toEqual([tab, `${tab}_cmd3`]);
  });
});
