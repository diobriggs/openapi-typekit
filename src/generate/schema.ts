import {
  arrayOf,
  BOOLEAN,
  indexSignature,
  intersection,
  isPrimitive,
  type Member,
  NEVER,
  NULL,
  NUMBER,
  property,
  record,
  STRING,
  tuple,
  type TypeNode,
  typeLiteral,
  union,
  unionNode,
  UNKNOWN,
} from "../ast/nodes.ts";
import { createRef, parseRef } from "../document/ref.ts";
import { DocumentError, isRecord, type JsonObject, resolveRef, toText, type TransformOptions } from "./context.ts";
import { jsdoc } from "./jsdoc.ts";
import { documentRefType, literal, omit, propertyName, withRequired } from "./literals.ts";

/** The type of a schema object (`transformSchemaObject` with default options). */
export function transformSchema(schema: unknown, options: TransformOptions): TypeNode {
  if (!schema) return NEVER;
  if (schema === true) return UNKNOWN;
  if (Array.isArray(schema) || typeof schema !== "object") {
    throw new DocumentError(
      `Expected SchemaObject, received ${Array.isArray(schema) ? "Array" : typeof schema} at ${options.path}`,
    );
  }
  const object = schema as JsonObject;
  if ("$ref" in object) return documentRefType(object.$ref, options);
  if (object.const !== null && object.const !== undefined) return literal(object.const);

  if (
    Array.isArray(object.enum) &&
    (!("type" in object) || object.type !== "object") &&
    !("properties" in object) &&
    !("additionalProperties" in object)
  ) {
    const members = object.enum.map((value) => literal(value));
    if ((Array.isArray(object.type) && object.type.includes("null")) || object.nullable) members.push(NULL);
    return union(members);
  }

  let finalType: TypeNode | undefined;
  const coreType = transformSchemaCore(object, options);
  const allOfTypes = allOfMembers(listOf(object.allOf ?? [], "allOf"), object.required, options);
  if (coreType || allOfTypes.length > 0) {
    const allOf = allOfTypes.length > 0 ? intersection(allOfTypes) : undefined;
    finalType = intersection([...(coreType ? [coreType] : []), ...(allOf ? [allOf] : [])]);
  }
  const anyOfTypes = unionMembers(listOf(object.anyOf ?? [], "anyOf"), "anyOf", options);
  if (anyOfTypes.length > 0) finalType = union([...(finalType ? [finalType] : []), ...anyOfTypes]);

  const oneOfTypes = unionMembers(listOf(oneOfSource(object), "oneOf"), "oneOf", options);
  if (oneOfTypes.length > 0) {
    finalType = oneOfTypes.every(isPrimitive)
      ? union([...(finalType ? [finalType] : []), ...oneOfTypes])
      : intersection([...(finalType ? [finalType] : []), union(oneOfTypes)]);
  }

  finalType ??= "type" in object ? record(STRING, NEVER) : UNKNOWN;
  if (finalType !== UNKNOWN && object.nullable) finalType = unionNode([finalType, NULL]);
  return finalType;
}

/** `oneOf`, or, as openapi-typescript reads it, the `enum` of an object schema without one. */
function oneOfSource(schema: JsonObject): unknown {
  if (schema.oneOf) return schema.oneOf;
  if ("type" in schema && schema.type === "object" && schema.enum) return schema.enum;
  return [];
}

function listOf(value: unknown, keyword: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new DocumentError(`${keyword} must be an array, got ${typeof value}`);
  return value;
}

function unionMembers(items: readonly unknown[], keyword: string, options: TransformOptions): TypeNode[] {
  return items.map((item, index) =>
    transformSchema(item, { ...options, path: createRef([options.path, keyword, String(index)]) }),
  );
}

function allOfMembers(items: readonly unknown[], required: unknown, options: TransformOptions): TypeNode[] {
  const { ctx } = options;
  return items.map((item) => {
    if (!isRecord(item)) throw new DocumentError(`allOf members must be schema objects at ${options.path}`);
    let itemType: TypeNode;
    if ("$ref" in item) {
      itemType = transformSchema(item, options);
      const ref = toText(item.$ref);
      const resolved = resolveRef(ctx.document, ref);
      if (isRecord(resolved) && "properties" in resolved && !ctx.discriminators.refsHandled.includes(ref)) {
        const { properties } = resolved;
        const validRequired = filterRequired(
          required,
          (key) =>
            properties !== undefined && properties !== null && Boolean((Object(properties) as JsonObject)[toText(key)]),
        );
        if (validRequired.length > 0) itemType = withRequired(itemType, validRequired, ctx);
      }
    } else {
      const itemRequired = [...spreadRequired(required)];
      if (Array.isArray(item.required)) itemRequired.push(...(item.required as unknown[]));
      itemType = transformSchema({ ...item, required: itemRequired }, options);
    }
    const discriminator = allOfDiscriminator(item, options);
    return discriminator ? omit(itemType, [(Object(discriminator) as JsonObject).propertyName]) : itemType;
  });
}

/** The discriminator recorded for the schema an `allOf` member references, or the member's own. */
function allOfDiscriminator(item: JsonObject, options: TransformOptions): unknown {
  if ("$ref" in item) {
    const inherited = options.ctx.discriminators.objects.get(toText(item.$ref));
    if (inherited) return inherited;
  }
  return item.discriminator;
}

/** `[...(required ?? [])]`: arrays and strings spread, anything else is not iterable. */
function spreadRequired(required: unknown): readonly unknown[] {
  if (required === undefined || required === null) return [];
  if (Array.isArray(required)) return required;
  if (typeof required === "string") return Array.from(required);
  throw new DocumentError(`required must be an array, got ${typeof required}`);
}

/** `(required ?? []).filter(keep)`. */
function filterRequired(required: unknown, keep: (key: unknown) => boolean): unknown[] {
  if (required === undefined || required === null) return [];
  if (!Array.isArray(required)) throw new DocumentError(`required must be an array, got ${typeof required}`);
  return required.filter(keep);
}

/** `required?.includes(key)`: arrays check membership, strings check for a substring. */
function requiredIncludes(required: unknown, key: string): boolean | undefined {
  if (required === undefined || required === null) return undefined;
  if (Array.isArray(required) || typeof required === "string") return required.includes(key);
  throw new DocumentError(`required must be an array, got ${typeof required}`);
}

/** The schema's own type, before `allOf`, `anyOf` and `oneOf` (`transformSchemaObjectCore`). */
function transformSchemaCore(schema: JsonObject, options: TransformOptions): TypeNode | undefined {
  const { ctx } = options;
  if ("type" in schema && schema.type) {
    const { type } = schema;
    if (type === "null") return NULL;
    if (type === "string") return STRING;
    if (type === "number" || type === "integer") return NUMBER;
    if (type === "boolean") return BOOLEAN;
    if (type === "array") return arrayType(schema, options);
    if (Array.isArray(type)) return multiTypeUnion(schema, type, options);
  }

  const members: Member[] = [];
  for (const keyword of ["allOf", "anyOf"]) {
    if (!schema[keyword]) continue;
    const discriminator =
      !schema.discriminator &&
      !ctx.discriminators.refsHandled.includes(options.path) &&
      ctx.discriminators.objects.get(options.path);
    if (discriminator) {
      members.unshift(discriminatorProperty(discriminator, options.path));
      break;
    }
  }

  if (
    (schema.properties && entriesOf(schema.properties).length > 0) ||
    ("additionalProperties" in schema && schema.additionalProperties) ||
    ("patternProperties" in schema && schema.patternProperties) ||
    ("$defs" in schema && schema.$defs)
  ) {
    members.push(...propertyMembers(schema, entriesOf(schema.properties ?? {}), options));
    if (isRecord(schema.$defs) && Object.keys(schema.$defs).length > 0) {
      members.push(property(propertyName("$defs"), typeLiteral(defsMembers(schema.$defs, options))));
    }

    const additionalKeys = objectKeyCount(schema.additionalProperties, "additionalProperties");
    const patternKeys = objectKeyCount(schema.patternProperties, "patternProperties");
    const indexTypes: TypeNode[] = [];
    if (additionalKeys !== undefined && additionalKeys > 0)
      indexTypes.push(transformSchema(schema.additionalProperties, options));
    if (schema.additionalProperties === true || additionalKeys === 0) indexTypes.push(UNKNOWN);
    if (patternKeys !== undefined && patternKeys > 0) {
      for (const [, value] of entriesOf(schema.patternProperties)) indexTypes.push(transformSchema(value, options));
    }
    if (indexTypes.length === 0) return members.length > 0 ? typeLiteral(members) : undefined;
    return intersection([
      ...(members.length > 0 ? [typeLiteral(members)] : []),
      typeLiteral([indexSignature("key", union(indexTypes))]),
    ]);
  }
  return members.length > 0 ? typeLiteral(members) : undefined;
}

function arrayType(schema: JsonObject, options: TransformOptions): TypeNode {
  let itemType = UNKNOWN;
  const { items } = schema;
  if (schema.prefixItems || Array.isArray(items)) {
    itemType = tuple(listOf(schema.prefixItems ?? items, "prefixItems").map((item) => transformSchema(item, options)));
  } else if (items) {
    const nestedArray = isRecord(items) && "type" in items && items.type === "array";
    itemType = nestedArray ? arrayOf(transformSchema(items, options)) : transformSchema(items, options);
  }
  return itemType.kind === "tuple" || itemType.kind === "array" ? itemType : arrayOf(itemType);
}

const ONE_OF_COVERED_TYPES = new Set<unknown>(["boolean", "string", "number", "integer", "null"]);

/** A union with one member per listed type, leaving out primitive types that a `oneOf` member already covers. */
function multiTypeUnion(schema: JsonObject, types: readonly unknown[], options: TransformOptions): TypeNode {
  const members: TypeNode[] = [];
  const { oneOf } = schema;
  for (const type of types) {
    if (Array.isArray(oneOf)) {
      if (ONE_OF_COVERED_TYPES.has(type) && oneOfHasType(oneOf, type)) continue;
      members.push(
        type === "null" || type === null ? NULL : transformSchema({ ...schema, type, oneOf: undefined }, options),
      );
    } else {
      members.push(type === "null" || type === null ? NULL : transformSchema({ ...schema, type }, options));
    }
  }
  return union(members);
}

function oneOfHasType(oneOf: readonly unknown[], type: unknown): boolean {
  return oneOf.some((item) => {
    if (typeof item !== "object") return false;
    if (item === null) throw new DocumentError("oneOf members must be schema objects, got null");
    return "type" in item && (item as JsonObject).type === type;
  });
}

function discriminatorProperty(discriminator: JsonObject, path: string): Member {
  let value: string | undefined = parseRef(path).pointer.pop();
  const { mapping } = discriminator;
  if (isRecord(mapping)) {
    const match = Object.entries(mapping).find(([, target]) => {
      if (typeof target !== "string")
        throw new DocumentError(`Discriminator mapping values must be strings at ${path}`);
      return target.startsWith("#") ? parseRef(target).pointer.pop() === value : target === value;
    });
    if (match) value = match[0];
  }
  return property(propertyName(discriminator.propertyName), literal(value));
}

/** `Object.entries` as JavaScript applies it to any value: strings give their characters, other primitives nothing. */
function entriesOf(value: unknown): [string, unknown][] {
  if (value === undefined || value === null) throw new DocumentError("Expected an object, got nothing");
  return Object.entries(Object(value) as JsonObject);
}

/** The number of keys of an object value, `undefined` for a non-object, as `typeof value === "object"` checks. */
function objectKeyCount(value: unknown, keyword: string): number | undefined {
  if (typeof value !== "object") return undefined;
  if (value === null) throw new DocumentError(`${keyword} must be a schema object, got null`);
  return Object.keys(value).length;
}

function propertyMembers(schema: JsonObject, properties: [string, unknown][], options: TransformOptions): Member[] {
  const { ctx } = options;
  return properties.map(([key, value]) => {
    if ((typeof value !== "object" && typeof value !== "boolean") || Array.isArray(value)) {
      throw new DocumentError(
        `${options.path}: invalid property ${key}. Expected Schema Object or boolean, got ${Array.isArray(value) ? "Array" : typeof value}`,
      );
    }
    if (value === null)
      throw new DocumentError(`${options.path}: invalid property ${key}. Expected Schema Object or boolean, got null`);
    const object = typeof value === "object" ? value : undefined;
    const ref = object && "$ref" in object ? object.$ref : undefined;
    const readOnly = object && "readOnly" in object ? object.readOnly : undefined;
    const hasDefault = object !== undefined && "default" in object && object.default !== undefined;
    const optional = !(
      requiredIncludes(schema.required, key) === true ||
      (hasDefault &&
        !options.path.includes("parameters") &&
        !options.path.includes("requestBody") &&
        !options.path.includes("requestBodies"))
    );
    const type = ref
      ? documentRefType(ref, options)
      : transformSchema(value, { ...options, path: createRef([options.path, key]) });
    return property(propertyName(key), type, {
      optional,
      readonly: Boolean(readOnly),
      comment: jsdoc(value, "schema", ctx),
    });
  });
}

function defsMembers(defs: JsonObject, options: TransformOptions): Member[] {
  return Object.entries(defs).map(([key, value]) => {
    if (!isRecord(value)) throw new DocumentError(`${options.path}: $defs entry ${key} must be a schema object`);
    return property(
      propertyName(key),
      transformSchema(value, { ...options, path: createRef([options.path, "$defs", key]) }),
      {
        readonly: "readOnly" in value && Boolean(value.readOnly),
        comment: jsdoc(value, "schema", options.ctx),
      },
    );
  });
}
