import { isRecord } from "./json.ts";
import { objectsIn } from "./walk.ts";

/**
 * The references in a parsed document that point outside it, to another file or a URL, each once, sorted: every
 * `$ref` string that doesn't start with `#`, wherever it is, even in an example; every `externalValue`, the example
 * files openapi-typescript downloads; and every discriminator `mapping` target written as a path to another file
 * (a schema name can't hold a `/`). A document is run only when neither generator could reach past it, which keeps
 * runs offline after the download and their results the same from run to run.
 */
export function externalRefs(document: unknown): string[] {
  const found = new Set<string>();
  for (const object of objectsIn(document)) {
    const { $ref, externalValue, discriminator } = object;
    if (typeof $ref === "string" && !$ref.startsWith("#")) found.add($ref);
    if (typeof externalValue === "string") found.add(externalValue);
    if (isRecord(discriminator) && isRecord(discriminator.mapping)) {
      for (const target of Object.values(discriminator.mapping)) {
        if (typeof target === "string" && !target.startsWith("#") && target.includes("/")) found.add(target);
      }
    }
  }
  return [...found].sort();
}
