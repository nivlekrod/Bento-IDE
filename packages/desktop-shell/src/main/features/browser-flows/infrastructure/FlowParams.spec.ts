import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { expectMode } from '@bento/test-support';
import { decodeLiteral, leakedSecret, referencedNames, replaceLiterals, substitutionTable } from './flowLiterals';
import { parseDotenv, readSecrets, scrubSecrets } from './flowSecrets';

describe('literais de texto do código gravado', () => {
  it('lê aspas simples, duplas e crase, com escapes', () => {
    expect(decodeLiteral("'it\\'s'")).toBe("it's");
    expect(decodeLiteral('"a\\"b\\\\c\\n"')).toBe('a"b\\c\n');
    expect(decodeLiteral("'\\u00e9\\x41\\u{1F600}'")).toBe('éA😀');
    expect(decodeLiteral('`sem ${x}`')).toBeNull();
    expect(decodeLiteral('`com \\${x}`')).toBe('com ${x}');
  });

  it('troca só o literal inteiro pelo parâmetro e diz o que usou', () => {
    const table = substitutionTable({ email: 'qa@x.dev' }, {});
    const code = "await page.getByRole('textbox', { name: 'Email' }).fill('qa@x.dev');\nawait page.goto(\"http://x/?u=qa@x.dev\");";
    const result = replaceLiterals(code, table);
    expect(result.code).toBe("await page.getByRole('textbox', { name: 'Email' }).fill(params.email);\nawait page.goto(\"http://x/?u=qa@x.dev\");");
    expect([...result.used]).toEqual(['params.email']);
  });

  it('acha o valor com aspas escapadas e em crase; segredo vence parâmetro', () => {
    const table = substitutionTable({ senha: "s'3nh\"a" }, { SENHA_QA: "s'3nh\"a" });
    expect(replaceLiterals(`fill('s\\'3nh"a'); fill("s'3nh\\"a"); fill(\`s'3nh"a\`);`, table).code).toBe('fill(secrets.SENHA_QA); fill(secrets.SENHA_QA); fill(secrets.SENHA_QA);');
  });

  it('segredo que sobrou dentro de outro texto é achado; nomes usados saem do código', () => {
    expect(leakedSecret("fill('x' + 'Segredo1')", { S: 'Segredo1' })).toBe('S');
    expect(leakedSecret('fill(secrets.S)', { S: 'Segredo1' })).toBeNull();
    expect(leakedSecret("fill('ab')", { S: 'ab' })).toBeNull();
    expect(referencedNames('fill(params.email); fill(secrets.SENHA_QA); params.email')).toEqual({ params: ['email'], secrets: ['SENHA_QA'] });
  });
});

describe('segredos locais (.bento/segredos.env)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bento-secrets-'));
  afterAll(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it('dotenv simples: comentário, export, aspas, chave inválida e vazio ficam de fora', () => {
    const text = '# QA\nSENHA_QA=abc=123\nexport EMAIL_QA="qa@x.dev"\nTOKEN=\'t 1\'\nminuscula=x\nVAZIO=\n  OUTRA = y \n';
    expect(parseDotenv(text)).toEqual({ SENHA_QA: 'abc=123', EMAIL_QA: 'qa@x.dev', TOKEN: 't 1', OUTRA: 'y' });
  });

  it('lê o arquivo da aba e deixa 0600; sem arquivo, nenhum', async () => {
    expect(await readSecrets(root)).toEqual({});
    fs.mkdirSync(path.join(root, '.bento'));
    fs.writeFileSync(path.join(root, '.bento', 'segredos.env'), 'SENHA=abc123\n', { mode: 0o644 });
    expect(await readSecrets(root)).toEqual({ SENHA: 'abc123' });
    expectMode(path.join(root, '.bento', 'segredos.env'), 0o600);
  });

  it('mensagem para a IA: valor vira <segredo:CHAVE>, o mais longo primeiro', () => {
    expect(scrubSecrets("waiting for getByText('abc123x') at abc123", { A: 'abc123', B: 'abc123x' })).toBe(
      "waiting for getByText('<segredo:B>') at <segredo:A>"
    );
  });
});
