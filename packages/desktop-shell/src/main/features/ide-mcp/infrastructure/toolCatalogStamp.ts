import { createHash } from 'node:crypto';
import { IDE_MCP_TOOLS } from '../application/IdeMcpTools';

/**
 * Resumo do catálogo do bento-ide (nomes e parâmetros, sem as descrições): muda quando entra, sai ou
 * muda de parâmetros alguma ferramenta. O Claude guarda a lista de quando abriu (R75).
 */
export function toolCatalogStamp(): string {
  const catalog = IDE_MCP_TOOLS.map(({ name, inputSchema }) => [name, inputSchema]);
  return createHash('sha256').update(JSON.stringify(catalog)).digest('hex').slice(0, 16);
}
