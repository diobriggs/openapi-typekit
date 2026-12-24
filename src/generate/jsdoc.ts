import { isRefObject } from "../document/ref.ts";
import { type Context, isPlainObject, type JsonObject, resolveLocalRef, toText } from "./context.ts";

const LINE_BREAK = /\r?\n/g;
const COMMENT_END = /\*\//g;
const CONTINUATION = "\n *     ";

/**
 * Objects whose `example` Redocly replaces with the value its `$ref` points to while bundling: schemas, parameters,
 * headers and media types. Other objects keep the reference as written.
 */
export type ExampleOwner = "schema" | "parameter" | "header" | "media-type" | "other";

/**
 * The text of the JSDoc comment openapi-typescript writes for an object (`addJSDocComment`), or `undefined` when it
 * writes none.
 */
export function jsdoc(value: unknown, owner: ExampleOwner, ctx: Context): string | undefined {
  if (!isPlainObject(value)) return undefined;
  const lines: string[] = [];
  if (value.title) lines.push(multiline(trimmed(value.title, "title")));
  if (value.summary) lines.push(multiline(trimmed(value.summary, "summary")));
  if (value.format) lines.push(`Format: ${toText(value.format)}`);
  if (value.deprecated) lines.push("@deprecated");
  const fields: Record<string, unknown> = {
    description: value.description,
    default: value.default,
    example: owner === "other" ? value.example : inlinedExample(value, ctx),
  };
  for (const [field, fieldValue] of Object.entries(fields)) {
    if (fieldValue === undefined) continue;
    if (fieldValue === "" && field === "description") continue;
    lines.push(`@${field} ${multiline(serialize(fieldValue).trim())}`);
  }
  if (Array.isArray(value.examples)) {
    for (const example of value.examples) lines.push(`@example ${multiline(serialize(example).trim())}`);
  }
  if ("const" in value) lines.push("@constant");
  if (value.enum) {
    let type = "unknown";
    if (Array.isArray(value.type))
      type = value.type.map((item) => (item === null || item === undefined ? "" : toText(item))).join("|");
    else if (typeof value.type === "string") type = value.type;
    lines.push(`@enum {${type}${value.nullable ? "|null" : ""}}`);
  }
  if (lines.length === 0) return undefined;
  const text =
    lines.length === 1 && !lines.some((line) => line.includes("\n"))
      ? `* ${lines.join("\n")} `
      : `*\n * ${lines.join("\n * ")}\n `;
  return text.replace(COMMENT_END, "*\\/");
}

function trimmed(value: unknown, field: string): string {
  if (typeof value !== "string") throw new TypeError(`${field} must be a string, got ${typeof value}`);
  return value.trim();
}

function multiline(text: string): string {
  return text.replace(LINE_BREAK, CONTINUATION);
}

function serialize(value: unknown): string {
  return typeof value === "object" ? JSON.stringify(value, null, 2) : toText(value);
}

/** `example`, with a `$ref` replaced by its target merged under the reference's other keys, as Redocly bundles it. */
function inlinedExample(owner: JsonObject, ctx: Context): unknown {
  const example = owner.example;
  if (!isRefObject(example)) return example;
  const target = resolveLocalRef(ctx, example.$ref);
  if (!isPlainObject(target)) return target;
  const siblings = Object.fromEntries(Object.entries(example).filter(([key]) => key !== "$ref"));
  return Object.assign({ ...siblings }, { ...target, ...siblings });
}
