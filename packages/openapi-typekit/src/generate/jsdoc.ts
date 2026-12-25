import { isPlainObject, toText } from "./context.ts";

const LINE_BREAK = /\r?\n/g;
const COMMENT_END = /\*\//g;
const CONTINUATION = "\n *     ";

/**
 * The text of the JSDoc comment openapi-typescript writes for an object (`addJSDocComment`), or `undefined` when it
 * writes none. A `$ref` used as an `example` has already been replaced by its target's content while bundling.
 */
export function jsdoc(value: unknown): string | undefined {
  if (!isPlainObject(value)) return undefined;
  const lines: string[] = [];
  if (value.title) lines.push(multiline(trimmed(value.title, "title")));
  if (value.summary) lines.push(multiline(trimmed(value.summary, "summary")));
  if (value.format) lines.push(`Format: ${toText(value.format)}`);
  if (value.deprecated) lines.push("@deprecated");
  const fields: Record<string, unknown> = {
    description: value.description,
    default: value.default,
    example: value.example,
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
    if (Array.isArray(value.type)) {
      type = value.type.map((item) => (item === null || item === undefined ? "" : toText(item))).join("|");
    } else if (typeof value.type === "string") {
      type = value.type;
    }
    lines.push(`@enum {${type}${value.nullable ? "|null" : ""}}`);
  }
  return lines.length === 0 ? undefined : blockComment(lines);
}

/** A JSDoc comment's text from its lines, laid out as openapi-typescript writes them: one line, or one per line. */
export function blockComment(lines: readonly string[]): string {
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
