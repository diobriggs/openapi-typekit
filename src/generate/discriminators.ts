import { createRef } from "../document/ref.ts";
import { DocumentError, type Discriminators, isRecord, type JsonObject, resolveRef, toText } from "./context.ts";

/*
 * openapi-typescript's `scanDiscriminators`, which runs before any type is generated. It records every discriminator
 * by the pointer of its schema, and adds the discriminator property, as a required string enum, to each schema a
 * discriminator maps to. It changes the document in place, so the order of its walk matters and is kept exactly.
 */

type Visitor = (object: JsonObject, path: readonly (string | number)[]) => void;

/** Visits every non-array object depth first, reading an object's keys only after the visitor has run on it. */
function walk(value: unknown, visit: Visitor, path: readonly (string | number)[] = []): void {
  if (!isRecord(value)) return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      walk(item, visit, [...path, index]);
    });
    return;
  }
  visit(value, path);
  for (const key of Object.keys(value)) walk(value[key], visit, [...path, key]);
}

interface MappingEntry {
  inferred?: string;
  defined?: string[];
}

export function scanDiscriminators(document: JsonObject): Discriminators {
  const objects = new Map<string, JsonObject>();
  const refsHandled: string[] = [];

  walk(document, (object, path) => {
    const { discriminator } = object;
    if (!isRecord(discriminator) || !discriminator.propertyName) return;
    const ref = createRef(path);
    objects.set(ref, discriminator);
    if (!object.oneOf || !Array.isArray(object.oneOf)) return;

    // A null-prototype object keeps the key order of the plain object openapi-typescript uses.
    const mapping = Object.create(null) as Record<string, MappingEntry>;
    for (const item of object.oneOf) {
      if (!isRecord(item)) throw new DocumentError(`oneOf members must be schema objects at ${ref}`);
      if (!("$ref" in item)) continue;
      if (typeof item.$ref !== "string") throw new DocumentError(`$ref must be a string at ${ref}`);
      const inferred = item.$ref.split("/").pop();
      if (inferred) (mapping[item.$ref] ??= {}).inferred = inferred;
    }
    for (const [mappedValue, mappedRef] of mappingEntries(discriminator)) {
      if (!mappedRef) continue;
      if (typeof mappedRef !== "string")
        throw new DocumentError(`Discriminator mapping values must be strings at ${ref}`);
      const key = mappedRef;
      if (!mapping[key]?.defined) mapping[key] = { defined: [] };
      mapping[key].defined?.push(mappedValue);
    }
    for (const [mappedRef, { inferred, defined }] of Object.entries(mapping)) {
      if (refsHandled.includes(mappedRef)) continue;
      if (!inferred && !defined) continue;
      const values = defined ?? [inferred];
      if (patchDiscriminatorEnum(document, mappedRef, values, discriminator)) refsHandled.push(mappedRef);
    }
  });

  walk(document, (object, path) => {
    if (!Array.isArray(object.allOf)) return;
    for (const item of object.allOf) {
      if (!isRecord(item)) throw new DocumentError(`allOf members must be schema objects at ${createRef(path)}`);
      if ("$ref" in item) {
        const inherited = typeof item.$ref === "string" ? objects.get(item.$ref) : undefined;
        // openapi-typescript stops looking at the rest of this allOf here.
        if (!inherited) return;
        const ref = createRef(path);
        const values = mappingEntries(inherited)
          .filter(([, target]) => target === ref)
          .map(([value]) => value);
        if (values.length > 0 && patchDiscriminatorEnum(document, ref, values, inherited)) refsHandled.push(ref);
        objects.set(ref, { ...inherited });
      } else if (isRecord(item.discriminator) && item.discriminator.propertyName) {
        objects.set(createRef(path), { ...item.discriminator });
      }
    }
  });

  return { objects, refsHandled };
}

/** The `mapping` entries as a `for...in` loop reads them, or none without a mapping. */
function mappingEntries(discriminator: JsonObject): [string, unknown][] {
  const { mapping } = discriminator;
  if (!mapping) return [];
  const entries: [string, unknown][] = [];
  const object = Object(mapping) as JsonObject;
  for (const key in object) entries.push([key, object[key]]);
  return entries;
}

function discriminatorEnum(values: readonly unknown[], previous: unknown): JsonObject {
  const description = isRecord(previous) ? previous.description : undefined;
  return {
    type: "string",
    enum: values,
    description: description
      ? `${toText(description)} (enum property replaced by openapi-typescript)`
      : "discriminator enum property added by openapi-typescript",
  };
}

/** Adds the discriminator property as a required enum to the schema at `ref` (`patchDiscriminatorEnum`). */
function patchDiscriminatorEnum(
  document: JsonObject,
  ref: string,
  values: readonly unknown[],
  discriminator: JsonObject,
): boolean {
  const schema = resolveRef(document, ref);
  const propertyName = toText(discriminator.propertyName);
  if (isRecord(schema) && schema.allOf) {
    if (!Array.isArray(schema.allOf)) throw new DocumentError(`allOf must be an array at ${ref}`);
    schema.allOf.push({
      type: "object",
      required: [discriminator.propertyName],
      properties: { [propertyName]: discriminatorEnum(values, undefined) },
    });
    return true;
  }
  if (isRecord(schema) && "type" in schema && schema.type === "object") {
    if (!isRecord(schema.properties)) {
      if (schema.properties) throw new DocumentError(`properties must be an object at ${ref}`);
      schema.properties = {};
    }
    if (!schema.required) {
      schema.required = [discriminator.propertyName];
    } else {
      if (!Array.isArray(schema.required)) throw new DocumentError(`required must be an array at ${ref}`);
      if (!schema.required.includes(discriminator.propertyName)) schema.required.push(discriminator.propertyName);
    }
    const properties = schema.properties as JsonObject;
    properties[propertyName] = discriminatorEnum(values, properties[propertyName]);
    return true;
  }
  return false;
}
