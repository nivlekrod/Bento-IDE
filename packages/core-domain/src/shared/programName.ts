/** Nome do programa numa palavra de comando: sem pasta, aspas nem a extensão do Windows. */
export function programName(word: string): string {
  return word.replace(/["']/g, '').replace(/^.*[\\/](?=.)/, '').replace(/\.(exe|com|cmd|bat|ps1)$/i, '');
}
