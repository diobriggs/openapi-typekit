import type { OpenApiVersion } from "../document/check.ts";
import { createRef, escapePointer, parseRef } from "../document/ref.ts";
import { DocumentError, type Discriminators, isRecord, type JsonObject, resolveRef, toText } from "./context.ts";

/*
 * openapi-typescript's `scanDiscriminators`, which runs before any type is generated. It records every discriminator
 * by the pointer of its schema, and adds the discriminator property, as a required string enum, to each schema a
 * discriminator maps to. It changes the document in place, so the order of its walk matters and is kept exactly. In an
 * OpenAPI 3.2 document, the schema a discriminator's `defaultMapping` names gets the property as optional instead,
 * since a payload without it is that schema.
 */

/**
 * The pointer of the schema an OpenAPI 3.2 discriminator's `defaultMapping` names, or `undefined` in other documents or
 * without one. Bundling has made every reference local, so the value is a pointer or a schema name in
 * `components.schemas`.
 */
export function defaultMappingRef(discriminator: JsonObject, version: OpenApiVersion): string | undefined {
  const target = discriminator.defaultMapping;
  if (version !== "3.2" || typeof target !== "string" || target === "") return undefined;
  return target.startsWith("#") ? target : `#/components/schemas/${escapePointer(target)}`;
}

/**
 * Whether the schema at `childRef` inherits `discriminator` from `parent`, a schema its `allOf` names or holds. That
 * needs `parent` to be a base, which doesn't list its own variants in `oneOf` or `anyOf`, and the child to have a
 * discriminator value of its own: a mapping entry pointing at it, or its name under `components.schemas`. Otherwise
 * the `allOf` only combines `parent` with the rest, and `parent` keeps its discriminator property. openapi-typescript
 * treats every such `allOf` as inheritance, omitting the property and adding a value no payload has
 * (openapi-typescript #1464).
 */
export function inheritsDiscriminator(parent: unknown, discriminator: JsonObject, childRef: string): boolean {
  if (!isRecord(parent) || "oneOf" in parent || "anyOf" in parent) return false;
  const named = parseRef(childRef).pointer.length === 3 && childRef.startsWith("#/components/schemas/");
  return named || mappingEntries(discriminator).some(([, target]) => target === childRef);
}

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

export function scanDiscriminators(document: JsonObject, version: OpenApiVersion): Discriminators {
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
      const optional = mappedRef === defaultMappingRef(discriminator, version);
      if (patchDiscriminatorEnum(document, mappedRef, values, discriminator, optional)) refsHandled.push(mappedRef);
    }
  });

  walk(document, (object, path) => {
    if (!Array.isArray(object.allOf)) return;
    for (const item of object.allOf) {
      // A member a redocly.yaml decorator emptied adds nothing (openapi-typescript stops on it).
      if (item === undefined) continue;
      if (!isRecord(item)) throw new DocumentError(`allOf members must be schema objects at ${createRef(path)}`);
      if ("$ref" in item) {
        const inherited = typeof item.$ref === "string" ? objects.get(item.$ref) : undefined;
        // openapi-typescript stops looking at the rest of this allOf here.
        if (!inherited) return;
        const ref = createRef(path);
        if (!inheritsDiscriminator(resolveRef(document, toText(item.$ref)), inherited, ref)) continue;
        const values = mappingEntries(inherited)
          .filter(([, target]) => target === ref)
          .map(([value]) => value);
        const optional = ref === defaultMappingRef(inherited, version);
        if (values.length > 0 && patchDiscriminatorEnum(document, ref, values, inherited, optional)) {
          refsHandled.push(ref);
        }
        objects.set(ref, { ...inherited });
      } else if (
        isRecord(item.discriminator) &&
        item.discriminator.propertyName &&
        inheritsDiscriminator(item, item.discriminator, createRef(path))
      ) {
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

/** Adds the discriminator property as an enum to the schema at `ref`, required unless `optional` (`patchDiscriminatorEnum`). */
function patchDiscriminatorEnum(
  document: JsonObject,
  ref: string,
  values: readonly unknown[],
  discriminator: JsonObject,
  optional: boolean,
): boolean {
  const schema = resolveRef(document, ref);
  const propertyName = toText(discriminator.propertyName);
  if (isRecord(schema) && schema.allOf) {
    if (!Array.isArray(schema.allOf)) throw new DocumentError(`allOf must be an array at ${ref}`);
    schema.allOf.push({
      type: "object",
      ...(optional ? {} : { required: [discriminator.propertyName] }),
      properties: { [propertyName]: discriminatorEnum(values, undefined) },
    });
    return true;
  }
  if (isRecord(schema) && "type" in schema && schema.type === "object") {
    if (!isRecord(schema.properties)) {
      if (schema.properties) throw new DocumentError(`properties must be an object at ${ref}`);
      schema.properties = {};
    }
    // A payload matching the default may leave the property out, so the default schema doesn't require it.
    if (!optional) {
      if (!schema.required) {
        schema.required = [discriminator.propertyName];
      } else {
        if (!Array.isArray(schema.required)) throw new DocumentError(`required must be an array at ${ref}`);
        if (!schema.required.includes(discriminator.propertyName)) schema.required.push(discriminator.propertyName);
      }
    }
    const properties = schema.properties as JsonObject;
    properties[propertyName] = discriminatorEnum(values, properties[propertyName]);
    return true;
  }
  return false;
}
