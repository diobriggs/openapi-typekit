import type { Member, Statement } from "../ast/nodes.ts";
import type { OpenApiVersion } from "../document/check.ts";
import { isRefObject, parseRef } from "../document/ref.ts";
import type { ActiveHooks } from "./hooks.ts";
import type { GenerateOptions } from "./options.ts";

export type JsonObject = Record<string, unknown>;

/** Any non-null object, arrays included, as JavaScript's `typeof value === "object"` checks. */
export function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null;
}

export function isPlainObject(value: unknown): value is JsonObject {
  return isRecord(value) && !Array.isArray(value);
}

export interface Discriminators {
  /** Discriminator objects by the pointer of the schema they apply to. */
  readonly objects: Map<string, JsonObject>;
  /** Pointers of schemas whose discriminator property was already added as a required enum. */
  readonly refsHandled: string[];
  /**
   * The `allOf` members that each schema inherits a discriminator through, by the schema's pointer. Those members'
   * types leave out the discriminator property, which the schema gives a value of its own. Members are kept as
   * objects, so an `allOf` nested in a member, which is generated under the same pointer, isn't mistaken for them.
   */
  readonly inheritedThrough: ReadonlyMap<string, ReadonlySet<JsonObject>>;
  /**
   * For each schema an OpenAPI 3.2 discriminator's `defaultMapping` names that inherits through a member which narrows
   * the discriminator property, the pointer of the schema that declares the discriminator. The default schema takes
   * the property as that schema declares it, since it is also the schema for any value the mapping doesn't name.
   */
  readonly restoredFrom: ReadonlyMap<string, string>;
}

/** A declaration printed after the root types, in the order it was first needed. */
export type FooterEntry =
  | { readonly kind: "operations"; readonly members: Member[] }
  | { readonly kind: "helper"; readonly name: string; readonly text: string }
  | { readonly kind: "declaration"; readonly statement: Statement };

export interface Context {
  readonly document: JsonObject;
  /** The OpenAPI version whose rules apply: a 3.2 document also gets 3.2's additions. */
  readonly version: OpenApiVersion;
  readonly options: GenerateOptions;
  readonly discriminators: Discriminators;
  readonly footer: FooterEntry[];
  /** Enum declarations by their values and metadata, for `dedupeEnums`. */
  readonly enumCache: Map<string, FooterEntry>;
  /** The Node API's hooks, when it was given any. */
  readonly hooks: ActiveHooks | undefined;
}

/** What every transform receives: where it is in the document, and the shared context. */
export interface TransformOptions {
  readonly path: string;
  readonly ctx: Context;
}

/**
 * An object's entries as openapi-typescript's `getEntries` reads them: sorted with `alphabetize`, and without
 * deprecated values with `excludeDeprecated`. A non-object value gives its entries as `Object.entries` does.
 */
export function entriesOf(value: unknown, options: GenerateOptions, what: string): [string, unknown][] {
  if (value === undefined || value === null) throw new DocumentError(`${what} must be an object`);
  let entries = Object.entries(Object(value) as JsonObject);
  if (options.alphabetize) entries.sort(([a], [b]) => a.localeCompare(b, "en-us", { numeric: true }));
  if (options.excludeDeprecated) {
    entries = entries.filter(([, item]) => !(isRecord(item) && "deprecated" in item && item.deprecated));
  }
  return entries;
}

/**
 * Text for a document value, as JavaScript's `String()` gives it. openapi-typescript builds names, pointers and
 * comments with template strings, so an unusual value (a number where a string belongs, an array) reads the way
 * JavaScript writes it.
 */
export function toText(value: unknown): string {
  if (typeof value === "string") return value;
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint" ||
    value === null ||
    value === undefined
  ) {
    return String(value);
  }
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return Array.from(value as ArrayLike<unknown>, (item) =>
      item === null || item === undefined ? "" : toText(item),
    ).join(",");
  }
  return "[object Object]";
}

/** Thrown for a document the generator cannot turn into correct types. */
export class DocumentError extends Error {
  override readonly name = "DocumentError";
}

/**
 * Follows a pointer the way openapi-typescript's `resolveRef` does: a step fails on a missing or falsy value, and a
 * target that is itself a reference is followed, giving up on a cycle. Returns `undefined` when it cannot resolve.
 */
export function resolveRef(document: JsonObject, ref: string, visited: readonly string[] = []): unknown {
  const { pointer } = parseRef(ref);
  if (pointer.length === 0) return undefined;
  let node: unknown = document;
  for (const key of pointer) {
    const next = isRecord(node) ? node[key] : undefined;
    if (!next) return undefined;
    node = next;
  }
  if (isRecord(node) && node.$ref) {
    const target = node.$ref;
    if (typeof target !== "string" || visited.includes(target)) return undefined;
    return resolveRef(document, target, [...visited, target]);
  }
  return node;
}

/**
 * Follows a reference within the document the way Redocly does while bundling: references met along the way and at
 * the end are followed. Throws when the reference points outside the document or cannot be resolved.
 */
export function resolveLocalRef(ctx: Context, ref: string, stack: readonly string[] = []): unknown {
  if (stack.includes(ref)) throw new DocumentError(`Self-referencing circular pointer: ${ref}`);
  const { uri, pointer } = parseRef(ref);
  if (uri !== null) {
    throw new DocumentError(`References to other files or URLs are not supported yet: ${ref}`);
  }
  let target: unknown = ctx.document;
  for (const segment of pointer) {
    if (!isRecord(target)) return missingRef(ref);
    if (target[segment] !== undefined) {
      target = target[segment];
    } else if (isRefObject(target)) {
      const followed = resolveLocalRef(ctx, target.$ref, [...stack, ref]);
      target = isRecord(followed) ? followed[segment] : undefined;
    } else {
      return missingRef(ref);
    }
  }
  if (target === undefined) return missingRef(ref);
  return isRefObject(target) ? resolveLocalRef(ctx, target.$ref, [...stack, ref]) : target;
}

function missingRef(ref: string): never {
  throw new DocumentError(`Can't resolve $ref: ${ref}`);
}
