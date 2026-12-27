import type { OpenApiVersion } from "../document/check.ts";
import { createRef, escapePointer } from "../document/ref.ts";
import { DocumentError, type Discriminators, isRecord, type JsonObject, resolveRef, toText } from "./context.ts";

/*
 * openapi-typescript's `scanDiscriminators`, which runs before any type is generated. It records every discriminator
 * by the pointer of its schema, and adds the discriminator property, as a required string enum, to each schema a
 * discriminator maps to. It changes the document in place, so the order of its walk matters and is kept exactly. In an
 * OpenAPI 3.2 document, the schema a discriminator's `defaultMapping` names gets no value of its own and keeps the
 * property as it declares it: it is the schema for a payload without the property and for any value the mapping
 * doesn't name.
 */

/**
 * The pointer of the schema an OpenAPI 3.2 discriminator's `defaultMapping` names, or `undefined` in other documents or
 * without one. Bundling has made every reference local, so the value is a pointer or a schema name in
 * `components.schemas`.
 */
function defaultMappingRef(discriminator: JsonObject, version: OpenApiVersion): string | undefined {
  const target = discriminator.defaultMapping;
  if (version !== "3.2" || typeof target !== "string" || target === "") return undefined;
  return target.startsWith("#") ? target : `#/components/schemas/${escapePointer(target)}`;
}

/**
 * Whether a schema with a discriminator is a base that other schemas inherit from through `allOf`, rather than a
 * union: its `oneOf` and `anyOf` reference no variants with `$ref`, the schemas a discriminator selects between.
 * Members written in place only constrain the base, such as "an email or a phone is required".
 */
function isBase(schema: unknown): boolean {
  if (!isRecord(schema)) return false;
  return !["oneOf", "anyOf"].some((keyword) => {
    const members = schema[keyword];
    return Array.isArray(members) && members.some((member) => isRecord(member) && "$ref" in member);
  });
}

/**
 * Whether the schema at `ref` has a name to serve as its discriminator value: it is a schema under
 * `components.schemas` or a `$defs` entry. A mapping that points at a schema elsewhere has made it a component by
 * now, since bundling saves mapping targets under `components.schemas`. The pointer is read as written, without
 * decoding, since a segment may hold any character.
 */
function isNamed(ref: string): boolean {
  const segments = ref.split("/");
  return (
    (segments.length === 4 && segments[0] === "#" && segments[1] === "components" && segments[2] === "schemas") ||
    (segments.length >= 3 && segments.at(-2) === "$defs")
  );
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
  // For each schema carrying an inherited discriminator, the pointer of the schema that declares it. A schema not
  // listed declares the discriminator it carries.
  const owners = new Map<string, string>();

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
      if (mappedRef === defaultMappingRef(discriminator, version)) continue;
      const values = defined ?? [inferred];
      if (patchDiscriminatorEnum(document, mappedRef, values, discriminator)) refsHandled.push(mappedRef);
    }
  });

  const inheritedThrough = new Map<string, Set<JsonObject>>();
  const restoredFrom = new Map<string, string>();
  // By pointer, as openapi-typescript scans: bundling can put one schema object at two pointers.
  const scanned = new Set<string>();
  const addMember = (ref: string, member: JsonObject): void => {
    let members = inheritedThrough.get(ref);
    if (!members) inheritedThrough.set(ref, (members = new Set()));
    members.add(member);
  };

  /*
   * An allOf inherits the discriminator of a member only when the member is a base and the schema with the allOf has
   * a name for its value. openapi-typescript treats every such allOf as inheritance, so a union or an unnamed schema
   * loses the discriminator property, and a named schema may get a value no payload has (openapi-typescript #1464).
   * A member that references a schema with an allOf of its own is scanned after that schema, so a schema listed
   * before its parent still inherits what the parent inherits.
   */
  const scanAllOf = (object: JsonObject, ref: string): void => {
    if (scanned.has(ref) || !Array.isArray(object.allOf)) return;
    scanned.add(ref);
    // As in openapi-typescript, the loop also visits a member patchDiscriminatorEnum adds to this allOf.
    for (const item of object.allOf as unknown[]) {
      // A member a redocly.yaml decorator emptied adds nothing (openapi-typescript stops on it).
      if (item === undefined) continue;
      if (!isRecord(item)) throw new DocumentError(`allOf members must be schema objects at ${ref}`);
      if ("$ref" in item) {
        const target = typeof item.$ref === "string" ? item.$ref : undefined;
        const parent = target === undefined ? undefined : resolveRef(document, target);
        if (target !== undefined && isRecord(parent)) scanAllOf(parent, target);
        const inherited = target === undefined ? undefined : objects.get(target);
        // openapi-typescript stops looking at the rest of this allOf here.
        if (target === undefined || inherited === undefined) return;
        if (!isBase(parent) || !isNamed(ref)) continue;
        const owner = owners.get(target) ?? target;
        if (ref === defaultMappingRef(inherited, version)) {
          // The default schema gets no value of its own, and passes the discriminator on to schemas that inherit from
          // it. A member that narrows the property, being a schema that inherits it, gives way to the owner's property.
          objects.set(ref, { ...inherited });
          owners.set(ref, owner);
          if (inheritedThrough.has(target)) {
            addMember(ref, item);
            restoredFrom.set(ref, owner);
          }
          continue;
        }
        const values = mappingEntries(inherited)
          .filter(([, mapped]) => mapped === ref)
          .map(([value]) => value);
        if (values.length > 0 && patchDiscriminatorEnum(document, ref, values, inherited)) {
          refsHandled.push(ref);
        }
        objects.set(ref, { ...inherited });
        owners.set(ref, owner);
        addMember(ref, item);
      } else if (isRecord(item.discriminator) && item.discriminator.propertyName && isBase(item) && isNamed(ref)) {
        objects.set(ref, { ...item.discriminator });
        addMember(ref, item);
      }
    }
  };
  walk(document, (object, path) => {
    if (Array.isArray(object.allOf)) scanAllOf(object, createRef(path));
  });

  return { objects, refsHandled, inheritedThrough, restoredFrom };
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
