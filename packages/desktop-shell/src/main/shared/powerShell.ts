/** Texto literal do PowerShell; ele também aceita as aspas curvas como aspas simples. */
export const powerShellText = (value: string): string => `'${value.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;
