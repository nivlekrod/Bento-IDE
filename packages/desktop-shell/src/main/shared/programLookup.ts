/** Acha um programa instalado na máquina. Devolve algo que abre sem shell: executável ou script do Node. */
export interface ProgramLookup {
  find(name: string): Promise<string | null>;
}
