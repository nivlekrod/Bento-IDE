/** Teclas que apagam o que já estava digitado na linha: Ctrl+U no bash, zsh e fish; Ctrl+Home no PowerShell e no cmd. */
export const CLEAR_LINE = { posix: '\u0015', windows: '\u001b[1;5H' } as const;
