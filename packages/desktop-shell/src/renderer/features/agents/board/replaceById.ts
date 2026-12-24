/** Substitui no lugar os que já estão na cena e acrescenta os novos no fim. */
export function replaceById<T extends { readonly id: string }>(existing: ReadonlyArray<T>, arriving: ReadonlyArray<T>): T[] {
  const byId = new Map(arriving.map((element) => [element.id, element]));
  const replaced = existing.map((element) => byId.get(element.id) ?? element);
  const known = new Set(existing.map((element) => element.id));
  return [...replaced, ...arriving.filter((element) => !known.has(element.id))];
}
