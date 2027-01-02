/** Orders ids by UTF-16 code units, the same on every machine, unlike a locale-aware comparison. */
export function compareIds(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
