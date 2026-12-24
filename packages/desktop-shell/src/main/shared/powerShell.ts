/** Texto literal do PowerShell; ele também aceita as aspas curvas como aspas simples. */
export const powerShellText = (value: string): string => `'${value.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;

/**
 * Começo de todo roteiro do Bento: só os módulos do próprio Windows. Sem isso o PowerShell procura cada
 * comando em tudo o que há instalado na máquina, o que já passou de 20 s, e pode achar um de mesmo nome.
 */
export const WINDOWS_MODULES_ONLY = String.raw`$env:PSModulePath = $PSHOME + '\Modules'`;
