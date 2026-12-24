/** Um argumento do jeito que os programas do Windows leem: barra só escapa quando vem antes de aspas. */
function quoted(arg: string): string {
  if (arg !== '' && !/[\s"]/.test(arg)) {
    return arg;
  }
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/** O Windows recebe uma linha só, não uma lista de argumentos. */
export const windowsCommandLine = (args: ReadonlyArray<string>): string => args.map(quoted).join(' ');
