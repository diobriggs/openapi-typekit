import type { UpstreamName } from "./model.ts";
import { UPSTREAM_NAMES } from "./packages.ts";
import type { TextRange } from "./text-edits.ts";

/** A place where text names a migrating package. */
export interface Mention extends TextRange {
  readonly name: UpstreamName;
}

/** `${NAME-word}` and `${NAME:-word}`: a name in the default after `-` would otherwise read as part of a longer one. */
const PARAMETER_DEFAULT = /\$\{[A-Za-z_]\w*:?-([^}]*)\}/g;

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
  for (const match of text.matchAll(PARAMETER_DEFAULT)) {
    const value = match[1] ?? "";
    found.push(...namesIn(value, match.index + match[0].length - 1 - value.length, pattern, names));
  }
  return found
    .filter((mention, index) => found.findIndex((other) => other.start === mention.start) === index)
    .sort((a, b) => a.start - b.start);
}

/** The names `pattern` finds in `text`, which starts at `offset` in the text being searched. */
function namesIn(text: string, offset: number, pattern: RegExp, names: readonly UpstreamName[]): Mention[] {
  return [...text.matchAll(pattern)].flatMap((match) => {
    const name = names.find((candidate) => candidate === match[0]);
    const start = offset + match.index;
    return name === undefined ? [] : [{ name, start, end: start + name.length }];
  });
}
