/** Bytes de uma pasta em disco, sem seguir links e sem as pastas de `exclude`; null se não deu para ler. */
export type FolderMeasure = (directory: string, exclude: ReadonlyArray<string>) => Promise<number | null>;
