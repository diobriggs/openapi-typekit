import { isRecord } from "./json.ts";

/**
 * The references in a parsed document that point outside it, to another file or a URL, each once, sorted: every
 * `$ref` string that doesn't start with `#`, wherever it is, even in an example; every `externalValue`, the example
 * files openapi-typescript downloads; and every discriminator `mapping` target written as a path to another file
 * (a schema name can't hold a `/`). A document is run only when neither generator could reach past it, which keeps
 * runs offline after the download and their results the same from run to run.
 *
 * The walk keeps its own stack rather than recursing, since real documents nest deeply.
 */
export function externalRefs(document: unknown): string[] {
  const found = new Set<string>();
  const pending: unknown[] = [document];
  while (pending.length > 0) {
    const value = pending.pop();
    if (Array.isArray(value)) {
      for (const item of value) pending.push(item);
      continue;
    }
    if (!isRecord(value)) continue;
    for (const [key, child] of Object.entries(value)) {
      if ((key === "$ref" || key === "externalValue") && typeof child === "string") {
        if (key === "externalValue" || !child.startsWith("#")) found.add(child);
        continue;
      }
      if (key === "discriminator" && isRecord(child) && isRecord(child.mapping)) {
        for (const target of Object.values(child.mapping)) {
          if (typeof target === "string" && !target.startsWith("#") && target.includes("/")) found.add(target);
        }
      }
      pending.push(child);
    }
  }
  return [...found].sort();
}
