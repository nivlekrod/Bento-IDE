/** Quem está gravando em cada arquivo agora: liga uma saída ao comando que a produz. */
export interface FileWriters {
  /** Linha de comando do primeiro shell que está com cada arquivo aberto; arquivo sem shell fica de fora. */
  shellsOf(files: ReadonlyArray<string>): Promise<ReadonlyMap<string, string>>;
}
