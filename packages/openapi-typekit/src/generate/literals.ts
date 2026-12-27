import {
  FALSE,
  indexedAccess,
  NEVER,
  NULL,
  type PropertyName,
  property,
  record,
  reference,
  STRING,
  TRUE,
  type TypeNode,
  tuple,
  typeLiteral,
  union,
  unionNode,
  UNKNOWN,
  arrayOf,
} from "../ast/nodes.ts";
import { parseRef } from "../document/ref.ts";
import { type Context, DocumentError, isRecord, resolveLocalRef, type TransformOptions } from "./context.ts";

const PROPERTY_IDENTIFIER = /^[A-Za-z_$][A-Za-z_$0-9]*$/;

/** A property name: a number when it reads as one, an identifier when it is one, otherwise a quoted string (`tsPropertyIndex`). */
export function propertyName(index: unknown): PropertyName {
  if (
    (typeof index === "number" && !(index < 0)) ||
    (typeof index === "string" && String(Number(index)) === index && !index.startsWith("-"))
  ) {
    return { kind: "numeric", text: String(index) };
  }
  if (typeof index === "string" && PROPERTY_IDENTIFIER.test(index)) return { kind: "identifier", text: index };
  return { kind: "string", value: String(index) };
}

/** The literal type of a JSON value (`tsLiteral`). Strings print as `JSON.stringify` writes them. */
export function literal(value: unknown): TypeNode {
  if (typeof value === "string") return { kind: "text", text: JSON.stringify(value) };
  if (typeof value === "number") return { kind: "number", value };
  if (typeof value === "boolean") return value ? TRUE : FALSE;
  if (value === null) return NULL;
  if (Array.isArray(value)) return value.length === 0 ? arrayOf(NEVER) : tuple(value.map((item) => literal(item)));
  if (typeof value === "object") {
    const members = Object.entries(value).map(([key, item]) => property(propertyName(key), literal(item)));
    return members.length > 0 ? typeLiteral(members) : record(STRING, NEVER);
  }
  return UNKNOWN;
}

function indexType(segment: unknown): TypeNode {
  if (typeof segment === "number") {
    if (segment < 0) throw new DocumentError(`Negative numbers can't index a type: ${String(segment)}`);
    return { kind: "number", value: segment };
  }
  if (typeof segment !== "string") throw new DocumentError(`Can't index a type with ${typeof segment}`);
  return { kind: "string", value: segment };
}

function isParameterObject(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && !value.$ref && Boolean(value.in);
}

/**
 * The type a reference points to, such as `components["schemas"]["Pet"]` (`oapiRef`). Under the root type and two
 * levels, `properties` segments are skipped; a reference to a parameter object ends in its location and name.
 */
export interface RefTypeOptions {
  /** Wrap the root in `FlattenedDeepRequired<...>`, as enum value arrays do. */
  readonly deep?: boolean;
  /** Segments to narrow with `Extract<..., { segment: unknown }>` before indexing, for enums inside a union. */
  readonly extractProperties?: readonly string[];
}

export function refType(path: string, resolved?: unknown, refOptions: RefTypeOptions = {}): TypeNode {
  const { pointer } = parseRef(path);
  const [root, ...rest] = pointer;
  if (root === undefined) throw new DocumentError(`Error parsing $ref: ${path}. Is this a valid $ref?`);
  const extract = new Set(refOptions.extractProperties ?? []);
  let type = reference(refOptions.deep ? `FlattenedDeepRequired<${root}>` : root);
  for (const segment of rest.slice(0, 2)) type = indexedAccess(type, indexType(segment));
  const tail = rest.slice(2);
  tail.forEach((segment, index) => {
    if (segment === "properties") return;
    if (isParameterObject(resolved) && index === tail.length - 1) {
      type = indexedAccess(indexedAccess(type, indexType(resolved.in)), indexType(resolved.name));
      return;
    }
    if (extract.has(segment)) {
      const narrowed = reference("Extract", [
        type,
        typeLiteral([property({ kind: "identifier", text: segment }, UNKNOWN)]),
      ]);
      type = indexedAccess(narrowed, indexType(segment));
      return;
    }
    type = indexedAccess(type, indexType(segment));
  });
  return type;
}

/** The type of a `$ref` taken from the document, after checking that it points to something in the document. */
export function documentRefType(ref: unknown, options: TransformOptions, resolved?: unknown): TypeNode {
  if (typeof ref !== "string") throw new DocumentError(`$ref must be a string at ${options.path}`);
  resolveLocalRef(options.ctx, ref);
  return refType(ref, resolved);
}

const WITH_REQUIRED = "type WithRequired<T, K extends keyof T> = T & {\n    [P in K]-?: T[P];\n};";

/** `WithRequired<type, "a" | "b">`, adding the helper type to the footer the first time (`tsWithRequired`). */
export function withRequired(type: TypeNode, keys: readonly unknown[], ctx: Context): TypeNode {
  if (keys.length === 0) return type;
  if (!ctx.footer.some((entry) => entry.kind === "helper" && entry.name === "WithRequired")) {
    ctx.footer.push({ kind: "helper", name: "WithRequired", text: WITH_REQUIRED });
  }
  return reference("WithRequired", [type, union(keys.map((key) => literal(key)))]);
}

/** `Omit<type, "a">` (`tsOmit`). Its key union is a union node even with one key, as openapi-typescript builds it. */
export function omit(type: TypeNode, keys: readonly unknown[]): TypeNode {
  return reference("Omit", [type, unionNode(keys.map((key) => literal(key)))]);
}

/** `Pick<type, "a">`, built as `omit` builds `Omit`. */
export function pick(type: TypeNode, keys: readonly unknown[]): TypeNode {
  return reference("Pick", [type, unionNode(keys.map((key) => literal(key)))]);
}
