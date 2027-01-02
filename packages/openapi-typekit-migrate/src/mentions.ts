import type { UpstreamName } from "./model.ts";
import { UPSTREAM_NAMES } from "./packages.ts";
import type { TextRange } from "./text-edits.ts";

/** A place where text names a migrating package. */
export interface Mention extends TextRange {
  readonly name: UpstreamName;
}

const LIST = new Intl.ListFormat("en-US", { type: "conjunction" });

/** The start of `${NAME-word}` or `${NAME:-word}`, whose default after `-` would otherwise read as part of a longer name. */
const PARAMETER_DEFAULT = String.raw`\$\{[A-Za-z_]\w*:?-`;

/**
 * Where the text names each migrating package as a whole word. `-`, `/`, `.` and `@` count as part of a name, so
 * `openapi-typescript-helpers`, `docs/openapi-typescript/x` and `@acme/openapi-typescript` don't name
 * openapi-typescript. Two things still do, because the person has to change each by hand: a name with a version
 * after it (`openapi-typescript@7`), and a path into `node_modules` (`node_modules/openapi-typescript/bin/cli.js`).
 * A full stop may also follow a name, as at the end of a sentence.
 */
export function mentions(text: string, migrating: ReadonlySet<UpstreamName>): Mention[] {
  const names = UPSTREAM_NAMES.filter((name) => migrating.has(name));
  if (names.length === 0) return [];
  const name = `(?:${names.join("|")})`;
  const pattern = new RegExp(
    String.raw`(?<![\w./@-])${name}(?![\w/-]|\.[\w./@-])|(?<=node_modules/(?:\.bin/)?)${name}(?![\w-])`,
    "g",
  );
  const found = namesIn(text, 0, pattern, names);
  // Each `${` is read to its own closing brace, so a default inside another default is read too.
  const parameter = new RegExp(PARAMETER_DEFAULT, "y");
  for (let start = text.indexOf("${"); start >= 0; start = text.indexOf("${", start + 2)) {
    parameter.lastIndex = start;
    const head = parameter.exec(text);
    if (head === null) continue;
    const value = text.slice(start + head[0].length, closingBrace(text, start + 1));
    found.push(...namesIn(value, start + head[0].length, pattern, names));
  }
  return found
    .filter((mention, index) => found.findIndex((other) => other.start === mention.start) === index)
    .sort((a, b) => a.start - b.start);
}

/** Where the brace opened at `open` closes, counting the braces nested inside; the end of the text when it doesn't. */
function closingBrace(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text.charAt(index) === "{") depth += 1;
    if (text.charAt(index) === "}") depth -= 1;
    if (depth === 0) return index;
  }
  return text.length;
}

/** The names `pattern` finds in `text`, which starts at `offset` in the text being searched. */
function namesIn(text: string, offset: number, pattern: RegExp, names: readonly UpstreamName[]): Mention[] {
  return [...text.matchAll(pattern)].flatMap((match) => {
    const name = names.find((candidate) => candidate === match[0]);
    const start = offset + match.index;
    return name === undefined ? [] : [{ name, start, end: start + name.length }];
  });
}

/** Names written the way a sentence lists them: `a`, `a and b`, `a, b, and c`. */
export function listOf(names: Iterable<string>): string {
  return LIST.format(names);
}
