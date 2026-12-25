import { createRequire } from "node:module";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, test } from "vitest";
import { parseYaml } from "../../src/document/parse.ts";
import { type Random, seededRandom } from "../generate/random-document.ts";

/*
 * The YAML parser against openapi-typescript 7.13.0's: Redocly 1's `parseYaml`, which runs js-yaml 4, from the
 * reference install. Every document parses to the same value, or is refused by both, except what Redocly 2 reads
 * differently, listed in docs/differences.md and pinned below.
 */

interface ReferenceYaml {
  readonly dump: (value: unknown, options: Readonly<Record<string, unknown>>) => string;
}

const requireFromReference = createRequire(path.resolve(import.meta.dirname, "../../reference/package.json"));
const redocly = requireFromReference("@redocly/openapi-core") as { parseYaml: (text: string) => unknown };
const yaml4 = requireFromReference("js-yaml") as ReferenceYaml;

type Outcome = { readonly value: unknown } | { readonly refused: true };

const REFUSED: Outcome = { refused: true };

function outcome(parse: () => unknown): Outcome {
  try {
    return { value: parse() };
  } catch {
    return REFUSED;
  }
}

const parsed = (text: string): Outcome => outcome(() => parseYaml(text, "document.yaml"));
const upstream = (text: string): Outcome => outcome(() => redocly.parseYaml(text));

function expectSameParse(text: string, label: string): void {
  // isDeepStrictEqual tells -0 from 0, and a Set or typed array from a plain object.
  expect(isDeepStrictEqual(parsed(text), upstream(text)), `${label}:\n${text}`).toBe(true);
}

const SAME: Readonly<Record<string, string>> = {
  "booleans in every spelling": "a: [true, True, TRUE, false, False, FALSE, yes, no, on, off, y, n, Yes, NO]",
  "integers in every notation": "a: [0, +0, 7, -7, +7, 0x1F, 0X1f, 0o17, 0O17, 017, 1_000, 09, 012345678]",
  "floats in every notation": "a: [1.5, -1.5, .5, 5., 1e3, 1E3, 1e-3, -1.5e+3, 1_0.5, 0.0, -0.0]",
  "special floats": "a: [.inf, .Inf, .INF, -.inf, +.inf, .nan, .NaN, .NAN, inf, nan]",
  "nulls in every spelling": "a: [null, Null, NULL, ~, nil, None]\nb:\nc: ~",
  "strings that look like other values":
    "a: ['true', \"1\", 1.2.3, 0x, 1e, 2026-12-24, 2026-12-24T10:00:00Z, 12:30:00, 1:20]",
  "explicit tags": "a: !!str 1\nb: !!int '2'\nc: !!float '3'\nd: !!bool 'true'\ne: !!binary aGVsbG8=",
  "ordered maps and pairs": "a: !!omap [{x: 1}, {y: 2}]\nb: !!pairs [{x: 1}, {x: 2}]",
  "merge keys": "base: &b { x: 1, y: 2 }\nother: &o { z: 3 }\none:\n  <<: *b\n  y: 9\nmany:\n  <<: [*b, *o]\n  w: 0",
  "number and boolean keys": "1: a\ntrue: b\n~: c\n1.5: d",
  "anchors and aliases": "a: &x [1, 2]\nb: *x\nc: &y { k: v }\nd: [*y, *y]",
  "folded and literal blocks":
    "a: >\n  one\n  two\n\n  three\nb: |\n  one\n   indented\nc: >-\n  strip\nd: |+\n  keep\n\ne: |2\n    explicit\n",
  "quoted escapes": 'a: "tab\\tnew\\nline \\x41 \\u00e9 \\U0001F600 \\"q\\" \\\\"\nb: \'it\'\'s\'\nc: "line\n  folded"',
  "comments and blank lines": '# heading\na: 1 # trailing\n\n# middle\nb: "#not a comment"',
  "flow collections": "a: {b: [1, {c: d}], e: [], f: {}}\ng: [a, 'b', \"c\", {d: e}]",
  "indented and compact sequences": "a:\n- 1\n- - 2\n  - 3\n- k: v\n  l: w",
  "document markers": "---\na: 1\n...\n",
  "a YAML directive": "%YAML 1.2\n---\na: 1",
  "several documents": "a: 1\n---\nb: 2",
  "an empty stream": "",
  "only comments": "# nothing here\n",
  "only a document marker": "---\n",
  "duplicate keys": "a: 1\na: 2",
  "a tab after a colon": "a:\t1",
  "Windows line endings": "a: 1\r\nb:\r\n  - x\r\n  - y\r\n",
  "a byte order mark": "\uFEFFa: 1",
  "unicode text": "name: café\nemoji: 😀\nrtl: עברית",
  "long plain strings": `a: ${"word ".repeat(40).trim()}`,
  "invalid indentation": "a:\n  b: 1\n c: 2",
  "an unclosed flow mapping": "a: {b: 1",
  JSON: '{"openapi": "3.1.0", "info": {"title": "T", "version": "1"}, "n": [1, 1.5e3, true, null]}',
};

/**
 * What Redocly 2, and so this parser, reads differently from js-yaml 4: YAML 1.1 forms that YAML 1.2 reads another way,
 * and blank files, which js-yaml 4 read as either nothing or null depending on the whitespace.
 */
const READ_DIFFERENTLY: readonly (readonly [string, string, Outcome])[] = [
  ["a binary integer is text", "a: 0b101", { value: { a: "0b101" } }],
  ["a float with a sign and no leading digit is a number", "a: +.5", { value: { a: 0.5 } }],
  ["minus zero stays minus zero", "a: -0", { value: { a: -0 } }],
  ["an explicitly tagged empty null is null", "a: !!null ''", { value: { a: null } }],
  ["a set is a JavaScript Set", "a: !!set { x, y }", { value: { a: new Set(["x", "y"]) } }],
  ["a sequence as a key is refused", "? [a, b]\n: 1", REFUSED],
  ["a file of blank lines and tabs is nothing", " \n\t\n", { value: undefined }],
];

describe("parseYaml", () => {
  test.each(Object.entries(SAME))("parses %s as openapi-typescript does", (label, text) => {
    expectSameParse(text, label);
  });

  test.each(READ_DIFFERENTLY)("reads as Redocly 2 does where js-yaml 4 differs: %s", (_, text, expected) => {
    expect(parsed(text)).toStrictEqual(expected);
    expect(isDeepStrictEqual(upstream(text), expected)).toBe(false);
  });

  test("parses random documents, written in many styles, as openapi-typescript does", () => {
    const random = seededRandom(0x7a41);
    for (let round = 0; round < 1_000; round += 1) {
      const text = yaml4.dump(randomValue(random, 3), {
        flowLevel: pick(random, [-1, 0, 1, 2]),
        quotingType: pick(random, ["'", '"']),
        forceQuotes: random() < 0.2,
        noCompatMode: random() < 0.5,
        lineWidth: pick(random, [80, 20, -1]),
        sortKeys: random() < 0.3,
      });
      expectSameParse(text, `random document ${String(round)}`);
      const scalars = `a: ${pick(random, SCALARS)}\nb: [${pick(random, SCALARS)}, ${pick(random, SCALARS)}]`;
      expectSameParse(scalars, `random scalars ${String(round)}`);
    }
  });
});

const SCALARS = [
  "true",
  "True",
  "TRUE",
  "yes",
  "off",
  "~",
  "null",
  "Null",
  "NULL",
  "",
  "0",
  "+1",
  "0x1F",
  "0o7",
  "017",
  "1_000",
  "1.5",
  ".5",
  "5.",
  "1e3",
  "-.inf",
  ".NaN",
  "2026-12-24",
  "12:30",
  "'1'",
  '"x"',
  "a b",
  "#",
  "-",
  "?",
  "&a",
];

function pick<T>(random: Random, items: readonly T[]): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error("pick() needs at least one item");
  return item;
}

function randomValue(random: Random, depth: number): unknown {
  const choice = random();
  if (depth <= 0 || choice < 0.5) {
    return pick<unknown>(random, [
      null,
      true,
      false,
      0,
      -7,
      1.5,
      1e21,
      Number.POSITIVE_INFINITY,
      Number.NaN,
      "",
      "plain",
      "two words",
      "true",
      "1",
      "0x10",
      "~",
      "line\nbreak",
      " padded ",
      "café",
      "a: b",
      "- item",
      "#hash",
      "quote's",
    ]);
  }
  if (choice < 0.75) return Array.from({ length: Math.floor(random() * 4) }, () => randomValue(random, depth - 1));
  const object: Record<string, unknown> = {};
  for (let index = 0; index < Math.floor(random() * 4); index += 1) {
    object[pick(random, ["a", "b", "1", "true", "key with space", "é", "~"])] = randomValue(random, depth - 1);
  }
  return object;
}
