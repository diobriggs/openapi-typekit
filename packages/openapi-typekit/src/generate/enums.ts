import { type EnumMember, reference, type TypeNode } from "../ast/nodes.ts";
import { type Context, DocumentError, type FooterEntry, isRecord, toText } from "./context.ts";
import { methodsOf } from "./methods.ts";

/*
 * TypeScript enums and enum value arrays, named exactly as openapi-typescript 7.13.0 names them (`tsEnum`,
 * `tsEnumMember`, `tsArrayLiteralExpression`, `makeApiPathsEnum`).
 *
 * openapi-typescript keeps one global regular expression for invalid characters and calls `test` on it, which carries
 * `lastIndex` from one call to the next and can change how a later name ending in symbols is cleaned up. These
 * functions use one shared expression in the same calls, in the same order, so names come out the same.
 */

const PROPERTY_IDENTIFIER = /^[A-Za-z_$][A-Za-z_$0-9]*$/;
const ENUM_INVALID_CHARACTERS = /[^A-Za-z_$0-9]+(.)?/g;
const INVALID_CHARACTERS = /[^A-Za-z_$0-9]+/g;
const SPECIAL_CHARACTERS = new Map([["+", "Plus"]]);

/** Metadata for one enum value, from `x-enum-varnames` and `x-enum-descriptions` or their alternatives. */
export interface EnumMetadata {
  readonly name?: unknown;
  readonly description?: unknown;
}

/** `name[0]` of a string: its first character, or `undefined` when it is empty. */
function firstCharacter(name: string): string | undefined {
  return name.length > 0 ? name.charAt(0) : undefined;
}

/** openapi-typescript's `sanitizeMemberName`. */
function sanitizeName(name: string): string {
  let sanitized = name.replace(ENUM_INVALID_CHARACTERS, (match: string) => {
    const last = match.charAt(match.length - 1);
    return INVALID_CHARACTERS.test(last) ? "" : last.toUpperCase();
  });
  if (Number(firstCharacter(name)) >= 0) sanitized = `Value${name}`;
  return sanitized;
}

function withFirst(name: string, change: (first: string) => string): string {
  const first = firstCharacter(name);
  if (first === undefined) throw new DocumentError("Can't name an enum from an empty path.");
  return `${change(first)}${name.substring(1)}`;
}

/** One enum member (`tsEnumMember`). */
function enumMember(value: string | number, metadata: EnumMetadata = {}): EnumMember {
  const rawName = metadata.name ?? String(value);
  if (typeof rawName !== "string") throw new DocumentError(`Enum member names must be strings, got ${typeof rawName}`);
  let name = rawName;
  if (!PROPERTY_IDENTIFIER.test(name)) {
    const first = firstCharacter(name);
    if (Number(first) >= 0) name = `Value${name}`.replace(".", "_");
    else if (first === "-") name = `ValueMinus${name.slice(1)}`;
    const invalid = name.match(INVALID_CHARACTERS);
    if (invalid) {
      name =
        invalid[0] === name
          ? `"${name}"`
          : name.replace(INVALID_CHARACTERS, (run: string) => SPECIAL_CHARACTERS.get(run) ?? "_");
    }
  }
  const { description } = metadata;
  if (description !== undefined && description !== null && typeof description !== "string") {
    throw new DocumentError(`Enum descriptions must be strings, got ${typeof description}`);
  }
  const trimmed = description?.trim();
  return { name, value, comment: trimmed ? ` ${trimmed}` : undefined };
}

/**
 * An exported enum declaration, as a footer entry (`tsEnum`). With `cache`, enums with the same values and metadata
 * share one declaration, keyed as openapi-typescript keys them: sorted values paired with metadata by position.
 */
export function enumDeclaration(
  name: string,
  values: readonly (string | number)[],
  metadata: readonly EnumMetadata[],
  ctx: Context,
  cache: boolean,
): FooterEntry {
  const enumName = withFirst(sanitizeName(name), (first) => first.toUpperCase());
  let key = "";
  if (cache) {
    key = [...values]
      .sort()
      .map((value, index) => {
        const entry = metadata[index];
        return `${toText(entry?.name ?? String(value))}:${entry?.description ? toText(entry.description) : ""}`;
      })
      .join(",");
    const cached = ctx.enumCache.get(key);
    if (cached) return cached;
  }
  const entry: FooterEntry = {
    kind: "declaration",
    statement: {
      kind: "enum",
      name: enumName,
      members: values.map((value, index) => enumMember(value, metadata[index])),
      form: ctx.options.enumObjects ? "const-object" : "enum",
    },
  };
  if (cache) ctx.enumCache.set(key, entry);
  return entry;
}

/** The enum's name, from a footer entry `enumDeclaration` returned. */
export function enumName(entry: FooterEntry): string {
  if (entry.kind !== "declaration" || entry.statement.kind !== "enum") throw new Error("Not an enum declaration.");
  return entry.statement.name;
}

const FLATTENED_DEEP_REQUIRED =
  "type FlattenedDeepRequired<T> = {\n    [K in keyof T]-?: FlattenedDeepRequired<T[K] extends unknown[] | undefined | null ? Extract<T[K], unknown[]>[number] : T[K]>;\n};";
const READONLY_ARRAY =
  "type ReadonlyArray<T> = [\n    Exclude<T, undefined>\n] extends [\n    unknown[]\n] ? Readonly<Exclude<T, undefined>> : Readonly<Exclude<T, undefined>[]>;";

function addHelper(ctx: Context, name: string, text: string): void {
  if (!ctx.footer.some((entry) => entry.kind === "helper" && entry.name === name)) {
    ctx.footer.push({ kind: "helper", name, text });
  }
}

/**
 * `export const nameValues: ReadonlyArray<type> = [values];` for `enumValues`, adding the two helper types it uses to
 * the footer first (`tsArrayLiteralExpression`).
 */
export function enumValuesDeclaration(
  name: string,
  elementType: TypeNode,
  values: readonly (string | number)[],
  ctx: Context,
): FooterEntry {
  const variableName = withFirst(sanitizeName(name), (first) => first.toLowerCase());
  addHelper(ctx, "FlattenedDeepRequired", FLATTENED_DEEP_REQUIRED);
  addHelper(ctx, "ReadonlyArray", READONLY_ARRAY);
  return {
    kind: "declaration",
    statement: { kind: "const", name: variableName, type: reference("ReadonlyArray", [elementType]), values },
  };
}

/**
 * The `ApiPaths` enum for `makePathsEnum`: one member per operation, named by operationId or method and path. In an
 * OpenAPI 3.2 document, QUERY operations and custom methods (`additionalOperations`) count too, in document order.
 */
export function pathsEnum(paths: Readonly<Record<string, unknown>>, ctx: Context): FooterEntry {
  const methods = new Set(methodsOf(ctx));
  const urls: string[] = [];
  const metadata: EnumMetadata[] = [];
  for (const [url, pathItem] of Object.entries(paths)) {
    if (pathItem === null || pathItem === undefined) throw new DocumentError(`Path item missing for ${url}`);
    const add = (method: string, operation: unknown): void => {
      if (operation === null || operation === undefined)
        throw new DocumentError(`Operation missing for ${method} ${url}`);
      const operationId = isRecord(operation) ? operation.operationId : undefined;
      let name: unknown = operationId;
      if (!operationId) {
        name = `${method}${url}`
          .split("/")
          .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`.replace(/{.*}|:.*|[^a-zA-Z\d_]+/, ""))
          .join("");
      }
      urls.push(url);
      metadata.push({ name });
    };
    for (const [key, value] of Object.entries(Object(pathItem) as Record<string, unknown>)) {
      if (ctx.version === "3.2" && key === "additionalOperations" && isRecord(value)) {
        for (const [method, operation] of Object.entries(value)) add(method, operation);
      } else if (methods.has(key)) {
        add(key, value);
      }
    }
  }
  return enumDeclaration("ApiPaths", urls, metadata, ctx, false);
}
