import {
  arrayOf,
  BOOLEAN,
  indexedAccess,
  indexSignature,
  intersection,
  isPrimitive,
  type Member,
  NEVER,
  NULL,
  NUMBER,
  property,
  type PropertyMember,
  type PropertyName,
  readonlyType,
  record,
  reference,
  rest,
  STRING,
  tuple,
  type TypeNode,
  typeLiteral,
  union,
  unionNode,
  UNDEFINED,
  UNKNOWN,
} from "../ast/nodes.ts";
import { createRef, parseRef } from "../document/ref.ts";
import {
  DocumentError,
  entriesOf,
  isRecord,
  type JsonObject,
  resolveRef,
  toText,
  type TransformOptions,
} from "./context.ts";
import { applyPostTransform, applyTransform, applyTransformProperty } from "./hooks.ts";
import { jsdoc } from "./jsdoc.ts";
import { enumDeclaration, enumName, enumValuesDeclaration } from "./enums.ts";
import { documentRefType, literal, omit, propertyName, refType, withRequired } from "./literals.ts";

/** The type of a schema object, after the `postTransform` hook (`transformSchemaObject`). */
export function transformSchema(
  schema: unknown,
  options: TransformOptions,
  fromAdditionalProperties = false,
): TypeNode {
  const type = transformSchemaWithComposition(schema, options, fromAdditionalProperties);
  return applyPostTransform(type, schema, options.path, options.ctx);
}

function transformSchemaWithComposition(
  schema: unknown,
  options: TransformOptions,
  fromAdditionalProperties: boolean,
): TypeNode {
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
    return enumType(object, object.enum, options, fromAdditionalProperties);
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

  finalType ??= "type" in object ? record(STRING, options.ctx.options.emptyObjectsUnknown ? UNKNOWN : NEVER) : UNKNOWN;
  if (finalType !== UNKNOWN && object.nullable) finalType = unionNode([finalType, NULL]);
  return finalType;
}

/**
 * An enum schema: a TypeScript enum with `enum`, otherwise a union of its values, plus an exported array of the values
 * with `enumValues`.
 */
function enumType(
  schema: JsonObject,
  values: readonly unknown[],
  options: TransformOptions,
  fromAdditionalProperties: boolean,
): TypeNode {
  const { ctx } = options;
  const enumPath = parseRef(options.path).pointer.join("/").replace("components/schemas", "");
  if (usesTypeScriptEnum(schema, values, options)) {
    const metadata = values.map((_, index) => ({
      name: itemAt(schema["x-enum-varnames"], index) ?? itemAt(schema["x-enumNames"], index),
      description: itemAt(schema["x-enum-descriptions"], index) ?? itemAt(schema["x-enumDescriptions"], index),
    }));
    // Values are strings and numbers here, so there is never a null to leave out.
    const entry = enumDeclaration(enumPath, values as (string | number)[], metadata, ctx, ctx.options.dedupeEnums);
    if (!ctx.footer.includes(entry)) ctx.footer.push(entry);
    return reference(enumName(entry));
  }
  const members = values.map((value) => literal(value));
  if ((Array.isArray(schema.type) && schema.type.includes("null")) || schema.nullable) members.push(NULL);
  const unionType = union(members);
  if (ctx.options.enumValues && values.every((value) => typeof value === "string" || typeof value === "number")) {
    const { pointer, extractProperties } = enumValuesPointer(parseRef(options.path).pointer);
    const target = refType(createRef(pointer), undefined, { deep: true, extractProperties });
    const elementType = fromAdditionalProperties ? indexedAccess(target, reference("string")) : target;
    ctx.footer.push(enumValuesDeclaration(`${enumPath}Values`, elementType, values, ctx));
  }
  return unionType;
}

/** Whether `enum` turns these values into a TypeScript enum: string and number values only, with metadata if required. */
function usesTypeScriptEnum(schema: JsonObject, values: readonly unknown[], options: TransformOptions): boolean {
  const { enum: enums, conditionalEnums } = options.ctx.options;
  if (!enums) return false;
  if (!values.every((value) => typeof value === "string" || typeof value === "number")) return false;
  if (!conditionalEnums) return true;
  return ["x-enum-varnames", "x-enumNames", "x-enum-descriptions", "x-enumDescriptions"].some((key) =>
    Array.isArray(schema[key]),
  );
}

/** `value?.[index]`, as JavaScript reads it from any value. */
function itemAt(value: unknown, index: number): unknown {
  if (value === undefined || value === null) return undefined;
  return (Object(value) as Record<number, unknown>)[index];
}

/**
 * The pointer an enum value array's type indexes, without `anyOf`/`oneOf` and their positions. The segments after such
 * a pair are also narrowed with `Extract`, as openapi-typescript does, since a union member can't be indexed directly.
 */
function enumValuesPointer(pointer: readonly string[]): { pointer: string[]; extractProperties: string[] } {
  const cleaned: string[] = [];
  const extractProperties: string[] = [];
  for (let index = 0; index < pointer.length; index += 1) {
    const segment = pointer[index] ?? "";
    if (
      (segment === "anyOf" || segment === "oneOf") &&
      index < pointer.length - 1 &&
      /^\d+$/.test(pointer[index + 1] ?? "")
    ) {
      index += 1;
      for (const remaining of pointer.slice(index + 1)) {
        if (remaining !== "anyOf" && remaining !== "oneOf" && !/^\d+$/.test(remaining))
          extractProperties.push(remaining);
      }
      continue;
    }
    cleaned.push(segment);
  }
  return { pointer: cleaned, extractProperties };
}

/** `oneOf`, or, as openapi-typescript reads it, the `enum` of an object schema without one. */
function oneOfSource(schema: JsonObject): unknown {
  if (schema.oneOf) return schema.oneOf;
  if ("type" in schema && schema.type === "object" && schema.enum) return schema.enum;
  return [];
}

function listOf(value: unknown, keyword: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new DocumentError(`${keyword} must be an array, got ${typeof value}`);
  // A hole, where a redocly.yaml decorator deleted a member it emptied, is read as `undefined`, as openapi-typescript's
  // loops read it: a oneOf or anyOf member that is `never`.
  return Array.from(value);
}

function unionMembers(items: readonly unknown[], keyword: string, options: TransformOptions): TypeNode[] {
  return items.map((item, index) =>
    transformSchema(item, { ...options, path: createRef([options.path, keyword, String(index)]) }),
  );
}

/** Keywords that only annotate a schema. */
const ANNOTATIONS: ReadonlySet<string> = new Set([
  "title",
  "description",
  "$comment",
  "deprecated",
  "example",
  "examples",
]);

/**
 * Whether an `allOf` member adds no type of its own, only `required` or nothing: annotations, `required`, and at most
 * `type: object` or an empty `properties`. openapi-typescript typed such a member by itself, which lost its `required`
 * (openapi-typescript #1474) or, for an empty object, intersected `Record<string, never>`, which made every property
 * `never` (#1520). Annotation-only members, and empty objects under `emptyObjectsUnknown`, already gave usable types
 * and keep them.
 */
function addsOnlyRequired(item: JsonObject, options: TransformOptions): boolean {
  const onlyRequired = Object.entries(item).every(
    ([key, value]) =>
      ANNOTATIONS.has(key) ||
      key === "required" ||
      (key === "type" && value === "object") ||
      (key === "properties" && isRecord(value) && Object.keys(value).length === 0),
  );
  const emptyObject = (item.type === "object" || "properties" in item) && !options.ctx.options.emptyObjectsUnknown;
  return onlyRequired && (spreadRequired(item.required).length > 0 || emptyObject);
}

/**
 * The types an `allOf` intersects. A member that adds only `required` leaves the intersection, and its `required`
 * joins the parent's, which applies to every other member, unless no member adds a type.
 */
function allOfMembers(items: readonly unknown[], parentRequired: unknown, options: TransformOptions): TypeNode[] {
  const { ctx } = options;
  // A member a decorator emptied adds nothing (openapi-typescript stops on it).
  const members = items
    .filter((item) => item !== undefined)
    .map((item) => {
      if (!isRecord(item)) throw new DocumentError(`allOf members must be schema objects at ${options.path}`);
      return item;
    });
  const requiredOnly = members.filter((item) => addsOnlyRequired(item, options));
  const typed = members.filter((item) => !requiredOnly.includes(item));
  const required =
    requiredOnly.length > 0 && typed.length > 0
      ? [...spreadRequired(parentRequired), ...requiredOnly.flatMap((item) => spreadRequired(item.required))]
      : parentRequired;
  return (typed.length > 0 ? typed : members).map((item) => {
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
    return discriminator ? omit(itemType, [discriminator.propertyName]) : itemType;
  });
}

/**
 * The discriminator the schema being transformed inherits through an `allOf` member, as the discriminator scan
 * decided: the one recorded for the schema the member references, or the member's own.
 */
function allOfDiscriminator(item: JsonObject, options: TransformOptions): JsonObject | undefined {
  const { ctx, path } = options;
  if (ctx.discriminators.inheritedThrough.get(path)?.has(item) !== true) return undefined;
  const discriminator = "$ref" in item ? ctx.discriminators.objects.get(toText(item.$ref)) : item.discriminator;
  return isRecord(discriminator) ? discriminator : undefined;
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

/** The type `binaryAsBlob` gives binary strings. */
const BLOB = reference("Blob");

/**
 * Whether a string schema is binary data, which `binaryAsBlob` types as `Blob`: `format: binary`, or, from OpenAPI 3.1,
 * where JSON Schema's `contentMediaType` describes media, a `contentMediaType` without a `contentEncoding` (which
 * would make it text, such as base64).
 */
function isBinary(schema: JsonObject, options: TransformOptions): boolean {
  const { ctx } = options;
  if (!ctx.options.binaryAsBlob) return false;
  if (schema.format === "binary") return true;
  return ctx.version !== "3.0" && "contentMediaType" in schema && !("contentEncoding" in schema);
}

/** The schema's own type, before `allOf`, `anyOf` and `oneOf` (`transformSchemaObjectCore`). */
function transformSchemaCore(schema: JsonObject, options: TransformOptions): TypeNode | undefined {
  const { ctx } = options;
  if ("type" in schema && schema.type) {
    const transformed = applyTransform(schema, options.path, ctx);
    if (transformed) return transformed.questionToken ? unionNode([transformed.type, UNDEFINED]) : transformed.type;
    const { type } = schema;
    if (type === "null") return NULL;
    if (type === "string") return isBinary(schema, options) ? BLOB : STRING;
    if (type === "number" || type === "integer") return NUMBER;
    if (type === "boolean") return BOOLEAN;
    if (type === "array") return arrayType(schema, options);
    if (Array.isArray(type)) return multiTypeUnion(schema, type, options);
  }

  const members: Member[] = [];
  let inherited: PropertyMember | undefined;
  for (const keyword of ["allOf", "anyOf"]) {
    if (!schema[keyword]) continue;
    const unmapped = ctx.discriminators.unmappedDefaults.get(options.path);
    if (unmapped !== undefined) {
      // A property the schema declares itself types it already.
      if (!isRecord(schema.properties) || !Object.hasOwn(schema.properties, unmapped)) {
        members.unshift(property(propertyName(unmapped), UNKNOWN, { optional: true, readonly: ctx.options.immutable }));
      }
      break;
    }
    // A schema gets a value of its own exactly when it inherits through a member.
    const discriminator =
      !schema.discriminator &&
      !ctx.discriminators.refsHandled.includes(options.path) &&
      ctx.discriminators.inheritedThrough.has(options.path) &&
      ctx.discriminators.objects.get(options.path);
    if (discriminator) {
      inherited = discriminatorProperty(discriminator, options);
      members.unshift(inherited);
      break;
    }
  }

  if (
    (schema.properties && rawEntries(schema.properties).length > 0) ||
    ("additionalProperties" in schema && schema.additionalProperties) ||
    ("patternProperties" in schema && schema.patternProperties) ||
    ("$defs" in schema && schema.$defs)
  ) {
    members.push(...propertyMembers(schema, entriesOf(schema.properties ?? {}, ctx.options, "properties"), options));
    if (inherited) declareInheritedValue(members, inherited);
    if (isRecord(schema.$defs) && Object.keys(schema.$defs).length > 0) {
      members.push(property(propertyName("$defs"), typeLiteral(defsMembers(schema.$defs, options))));
    }

    const additionalKeys = objectKeyCount(schema.additionalProperties, "additionalProperties");
    const patternKeys = objectKeyCount(schema.patternProperties, "patternProperties");
    const indexTypes: TypeNode[] = [];
    if (additionalKeys !== undefined && additionalKeys > 0) {
      indexTypes.push(transformSchema(schema.additionalProperties, options, true));
    }
    if (
      schema.additionalProperties === true ||
      additionalKeys === 0 ||
      (!schema.additionalProperties && ctx.options.additionalProperties)
    ) {
      indexTypes.push(UNKNOWN);
    }
    if (patternKeys !== undefined && patternKeys > 0) {
      for (const [, value] of entriesOf(schema.patternProperties, ctx.options, "patternProperties")) {
        indexTypes.push(transformSchema(value, options));
      }
    }
    if (indexTypes.length === 0) return members.length > 0 ? typeLiteral(members) : undefined;
    return intersection([
      ...(members.length > 0 ? [typeLiteral(members)] : []),
      typeLiteral([indexSignature("key", union(indexTypes), ctx.options.immutable)]),
    ]);
  }
  return members.length > 0 ? typeLiteral(members) : undefined;
}

/** The longest output `arrayLength` writes tuples for, by openapi-typescript's estimate of their total size. */
const MAX_TUPLE_CODE_SIZE = 30;

function arrayType(schema: JsonObject, options: TransformOptions): TypeNode {
  const { ctx } = options;
  let itemType = UNKNOWN;
  const { items } = schema;
  if (schema.prefixItems || Array.isArray(items)) {
    itemType = tuple(listOf(schema.prefixItems ?? items, "prefixItems").map((item) => transformSchema(item, options)));
  } else if (items) {
    const nestedArray = isRecord(items) && "type" in items && items.type === "array";
    itemType = nestedArray ? arrayOf(transformSchema(items, options)) : transformSchema(items, options);
  }
  if (ctx.options.arrayLength) {
    const tuples = lengthTuples(schema, itemType);
    if (tuples !== undefined) return tuples;
  }
  const finalType = itemType.kind === "tuple" || itemType.kind === "array" ? itemType : arrayOf(itemType);
  return ctx.options.immutable ? readonlyType(finalType) : finalType;
}

/** A length limit: a number of at least 0, or `undefined` when the schema gives none or an invalid one. */
function lengthLimit(value: unknown): number | undefined {
  return typeof value === "number" && value >= 0 ? value : undefined;
}

/**
 * Tuples for `minItems` and `maxItems` (`arrayLength`), or `undefined` when they don't apply: one tuple per allowed
 * length, a rest element when there is no maximum, and `never` when the maximum is below the minimum.
 *
 * Three openapi-typescript bugs are fixed here rather than copied (see "Differences from openapi-typescript"): for a
 * range it writes tuples of length 0 to `maxItems - minItems` instead of `minItems` to `maxItems`; an impossible range
 * gives `never` only when `maxItems` is above 0; and a `maxItems` that isn't a number gives `never` instead of being
 * ignored. Its size estimate already counts the lengths `minItems` to `maxItems`, which is what this builds.
 */
function lengthTuples(schema: JsonObject, itemType: TypeNode): TypeNode | undefined {
  const min = lengthLimit(schema.minItems) ?? 0;
  const max = lengthLimit(schema.maxItems);
  if (min === 0 && max === undefined) return undefined;
  if (max !== undefined && max < min) return NEVER;
  const estimatedSize = max === undefined ? min : (max * (max + 1) - min * (min - 1)) / 2;
  if (estimatedSize >= MAX_TUPLE_CODE_SIZE) return undefined;
  const repeat = (count: number): TypeNode[] => {
    const elements: TypeNode[] = [];
    for (let index = 0; index < count; index += 1) elements.push(itemType);
    return elements;
  };
  if (max === undefined) return tuple([...repeat(min), rest(arrayOf(itemType))]);
  const tuples: TypeNode[] = [];
  for (let length = min; length <= max; length += 1) tuples.push(tuple(repeat(length)));
  return union(tuples);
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

/**
 * A schema that declares its inherited discriminator property itself gets the value in that declaration, which keeps
 * its comment, instead of a second member with the same name, which doesn't compile.
 */
function declareInheritedValue(members: Member[], inherited: PropertyMember): void {
  const name = propertyNameText(inherited.name);
  for (const [index, member] of members.entries()) {
    if (member === inherited || member.kind !== "property" || propertyNameText(member.name) !== name) continue;
    members[index] = { ...member, type: inherited.type, optional: false };
    members.splice(members.indexOf(inherited), 1);
    return;
  }
}

/** The text a property name stands for, whichever way it is written. */
function propertyNameText(name: PropertyName): string {
  return name.kind === "string" ? name.value : name.text;
}

function discriminatorProperty(discriminator: JsonObject, options: TransformOptions): PropertyMember {
  const { path } = options;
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
  return property(propertyName(discriminator.propertyName), literal(value), {
    readonly: options.ctx.options.immutable,
  });
}

/** `Object.entries` as JavaScript applies it to any value: strings give their characters, other primitives nothing. */
function rawEntries(value: unknown): [string, unknown][] {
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
  const members: Member[] = [];
  for (const [key, value] of properties) {
    if ((typeof value !== "object" && typeof value !== "boolean") || Array.isArray(value)) {
      throw new DocumentError(
        `${options.path}: invalid property ${key}. Expected Schema Object or boolean, got ${Array.isArray(value) ? "Array" : typeof value}`,
      );
    }
    if (value === null) {
      throw new DocumentError(`${options.path}: invalid property ${key}. Expected Schema Object or boolean, got null`);
    }
    const object = typeof value === "object" ? value : undefined;
    const ref = object && "$ref" in object ? object.$ref : undefined;
    const readOnly = Boolean(object && "readOnly" in object && object.readOnly);
    const writeOnly = Boolean(object && "writeOnly" in object && object.writeOnly);
    if (ctx.options.excludeDeprecated) {
      const target = ref ? resolveRef(ctx.document, toText(ref)) : value;
      if (isRecord(target) && target.deprecated) continue;
    }
    const required =
      requiredIncludes(schema.required, key) === true ||
      (schema.required === undefined && ctx.options.propertiesRequiredByDefault);
    const path = createRef([options.path, key]);
    let type = ref ? documentRefType(ref, options) : transformSchema(value, { ...options, path });
    let optional = !required;
    const transformed = applyTransform(value, path, ctx);
    if (transformed) {
      type = transformed.type;
      optional ||= transformed.questionToken;
    }
    const member = property(propertyName(key), withReadWriteMarker(type, readOnly, writeOnly, options), {
      optional,
      readonly: ctx.options.immutable || (!ctx.options.readWriteMarkers && readOnly),
    });
    // The schema's own comment goes below any comment the hook adds, as openapi-typescript adds it after the hook.
    members.push(withComment(applyTransformProperty(member, key, value, path, ctx), jsdoc(value)));
  }
  return members;
}

function withComment(member: PropertyMember, comment: string | undefined): PropertyMember {
  return comment === undefined ? member : { ...member, comments: [...member.comments, comment] };
}

function defsMembers(defs: JsonObject, options: TransformOptions): Member[] {
  const { ctx } = options;
  return Object.entries(defs).map(([key, value]) => {
    if (!isRecord(value)) throw new DocumentError(`${options.path}: $defs entry ${key} must be a schema object`);
    const readOnly = "readOnly" in value && Boolean(value.readOnly);
    const writeOnly = "writeOnly" in value && Boolean(value.writeOnly);
    const path = createRef([options.path, "$defs", key]);
    const type = transformSchema(value, { ...options, path });
    const member = property(propertyName(key), withReadWriteMarker(type, readOnly, writeOnly, options), {
      readonly: ctx.options.immutable || (!ctx.options.readWriteMarkers && readOnly),
    });
    return withComment(applyTransformProperty(member, key, value, path, ctx), jsdoc(value));
  });
}

/** `$Read<T>` or `$Write<T>` around a read-only or write-only property's type, with `readWriteMarkers`. */
function withReadWriteMarker(
  type: TypeNode,
  readOnly: boolean,
  writeOnly: boolean,
  options: TransformOptions,
): TypeNode {
  if (!options.ctx.options.readWriteMarkers || (readOnly && writeOnly)) return type;
  if (readOnly) return reference("$Read", [type]);
  if (writeOnly) return reference("$Write", [type]);
  return type;
}
