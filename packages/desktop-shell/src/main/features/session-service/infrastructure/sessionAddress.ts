import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Onde o serviço atende e onde está o segredo de quem pode falar com ele. */
export interface SessionAddress {
  readonly pipe: string;
  readonly tokenFile: string;
}

/** O endereço sai da pasta das sessões (que é da pessoa): duas pessoas, ou dois testes, nunca se cruzam. */
export function sessionAddressOf(socketPath: string): SessionAddress {
  const id = crypto.createHash('sha256').update(path.resolve(socketPath).toLowerCase()).digest('hex').slice(0, 24);
  return { pipe: `\\\\.\\pipe\\bento-pty-${id}`, tokenFile: `${socketPath}.token` };
}

/** Cria o segredo; se outro Bento criou no mesmo instante, vale o dele. */
function createToken(tokenFile: string): void {
  fs.mkdirSync(path.dirname(tokenFile), { recursive: true, mode: 0o700 });
  const fresh = `${tokenFile}.${process.pid}`;
  fs.writeFileSync(fresh, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  try {
    // O link só aparece com o conteúdo inteiro, e não troca o que outro processo já pôs.
    fs.linkSync(fresh, tokenFile);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw error;
    }
  } finally {
    fs.unlinkSync(fresh);
  }
}

/** Lê o segredo; na primeira vez, cria. Depois de criado, nunca muda. */
export function ensureSessionToken({ tokenFile }: SessionAddress): string {
  if (!fs.existsSync(tokenFile)) {
    createToken(tokenFile);
  }
  return fs.readFileSync(tokenFile, 'utf8');
}
