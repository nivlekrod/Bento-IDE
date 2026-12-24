import URI from '@theia/core/lib/common/uri';

const DRIVE = /^[a-zA-Z]:[\\/]/;
const NETWORK = /^\\\\([^\\/]+)([\\/].*)$/;

/** Caminho inteiro de qualquer um dos dois sistemas, como o main manda. */
export function isNativeAbsolute(value: string): boolean {
  return value.startsWith('/') || DRIVE.test(value) || NETWORK.test(value);
}

/** O caminho como o Theia o guarda nas URIs: `C:\x` vira `/c:/x`; o do Linux fica como está. */
export function uriPath(native: string): string {
  return DRIVE.test(native) ? `/${native.charAt(0).toLowerCase()}${native.slice(1).replaceAll('\\', '/')}` : native;
}

export function fileUri(native: string): URI {
  const [, server, rest] = NETWORK.exec(native) ?? [];
  const file = new URI().withScheme('file');
  return server && rest ? file.withAuthority(server).withPath(rest.replaceAll('\\', '/')) : file.withPath(uriPath(native));
}
