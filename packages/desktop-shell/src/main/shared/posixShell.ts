/** Um argumento de `sh`: nada dentro das aspas simples é interpretado. */
export function singleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
