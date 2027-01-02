import { isRecord } from "./json.ts";

/**
 * Every object in a parsed document, the document itself included, arrays walked through but not yielded. The walk
 * keeps its own stack rather than recursing, since real documents nest deeply.
 */
export function* objectsIn(document: unknown): Generator<Readonly<Record<string, unknown>>> {
  const pending: unknown[] = [document];
  while (pending.length > 0) {
    const value = pending.pop();
    if (Array.isArray(value)) {
      for (const item of value) pending.push(item);
    } else if (isRecord(value)) {
      yield value;
      for (const child of Object.values(value)) pending.push(child);
    }
  }
}
