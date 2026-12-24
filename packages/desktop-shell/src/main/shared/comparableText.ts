/**
 * Conteúdo para comparar arquivos: o mesmo texto com CRLF (Windows, `core.autocrlf`) ou LF dá igual.
 * Binário (tem byte zero) fica como está.
 */
export function comparableText(content: Buffer): Buffer {
  if (content.includes(0) || !content.includes('\r\n')) {
    return content;
  }
  return Buffer.from(content.toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
}
