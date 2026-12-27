import { isRecord, type JsonObject } from "./context.ts";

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
 * Whether a member of an `allOf`, `oneOf` or `anyOf` adds no type of its own: only annotations, `required`, and at
 * most `type: object` or an empty `properties`.
 */
export function addsNoType(member: JsonObject): boolean {
  return Object.entries(member).every(
    ([key, value]) =>
      ANNOTATIONS.has(key) ||
      key === "required" ||
      (key === "type" && value === "object") ||
      (key === "properties" && isRecord(value) && Object.keys(value).length === 0),
  );
}
