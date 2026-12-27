/**
 * JSON references and pointers, with the exact semantics openapi-typescript 7.13.0 gets from Redocly's `ref-utils`.
 * Generated paths are compared as strings in places (for example, whether a path contains "parameters"), so these
 * must produce the same strings, quirks included.
 */

export interface ParsedRef {
  /** The part before `#`, or `null` for a reference within the same document. */
  readonly uri: string | null;
  /** Unescaped pointer segments, with empty segments dropped. */
  readonly pointer: string[];
}

function unescapePointer(fragment: string): string {
  return decodeURIComponent(fragment.replace(/~1/g, "/").replace(/~0/g, "~"));
}

export function escapePointer(fragment: string | number): string {
  if (typeof fragment === "number") return String(fragment);
  return fragment.replace(/~/g, "~0").replace(/\//g, "~1");
}

function parsePointer(pointer: string): string[] {
  return pointer
    .split("/")
    .map(unescapePointer)
    .filter((segment) => segment !== "");
}

export function parseRef(ref: string): ParsedRef {
  // Splits on every "#/", keeping only the first two pieces, as Redocly does.
  const [uri = "", pointer = ""] = ref.split("#/");
  return { uri: (uri.endsWith("#") ? uri.slice(0, -1) : uri) || null, pointer: parsePointer(pointer) };
}

/** Joins parts into a `#/...` pointer, expanding any part that is itself a reference (openapi-typescript's `createRef`). */
export function createRef(parts: readonly (string | number | undefined)[]): string {
  let pointer = "#";
  for (const part of parts) {
    if (part === undefined || part === "") continue;
    const nested = parseRef(String(part)).pointer;
    if (nested.length > 0) {
      for (const segment of nested) pointer += `/${escapePointer(segment)}`;
    } else {
      pointer += `/${escapePointer(part)}`;
    }
  }
  return pointer;
}

/** Whether a value is a reference object: a plain object whose `$ref` is a string. */
export function isRefObject(value: unknown): value is { readonly $ref: string } & Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).$ref === "string"
  );
}

/** Whether a reference is an http or https URL, which the URL loader fetches; any other reference is a file path. */
export function isAbsoluteUrl(ref: string): boolean {
  return ref.startsWith("http://") || ref.startsWith("https://");
}
