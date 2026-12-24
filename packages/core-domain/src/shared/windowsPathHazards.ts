import { isWindowsPath, pathKey } from './paths';

/** Nome que o Windows abre como dispositivo em qualquer pasta, mesmo com extensão (`aux.txt`). */
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])\s*(\..*)?$/i;
const NETWORK_PREFIX = /^[\\/]{2}/;
const DRIVE_PREFIX = /^[a-zA-Z]:[\\/]/;
const SEPARATORS = /[\\/]+/;

function isUnsafeName(name: string): boolean {
  if (name === '.' || name === '..') {
    return false;
  }
  // `:` abre um fluxo escondido do arquivo; ponto e espaço no fim somem quando o Windows abre.
  return name.includes(':') || /[. ]$/.test(name) || DEVICE.test(name);
}

/** `//servidor/compartilhamento` de um caminho de rede, para comparar. */
function shareOf(value: string): string {
  return pathKey(value).split('/').slice(0, 4).join('/');
}

/**
 * Entrada que, com a aba numa pasta do Windows, abriria outra coisa que não o arquivo escrito:
 * dispositivo, fluxo escondido, outra unidade sem barra ou rede. Checar antes de tocar no disco:
 * só consultar `\\servidor\x` já manda a credencial do usuário para o servidor.
 */
export function isWindowsPathHazard(root: string, input: string): boolean {
  if (!isWindowsPath(root)) {
    return false;
  }
  if (NETWORK_PREFIX.test(input) && (!isWindowsPath(input) || shareOf(input) !== shareOf(root))) {
    return true;
  }
  return input
    .replace(DRIVE_PREFIX, '')
    .split(SEPARATORS)
    .some((name) => name.length > 0 && isUnsafeName(name));
}
