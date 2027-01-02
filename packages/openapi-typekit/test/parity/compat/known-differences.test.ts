import { readFile } from "node:fs/promises";
import * as prettier from "prettier";
import { describe, expect, test } from "vitest";
import { CAUSES } from "../../../parity/compat/causes.ts";
import {
  formatKnown,
  KNOWN_FILE,
  type KnownDifference,
  parseKnown,
  recordCause,
} from "../../../parity/compat/known-differences.ts";
import type { CaseRecord } from "../../../parity/compat/run-case.ts";

const hash = (digit: string): string => digit.repeat(64);

function entry(document: string, optionSet: string, causes: string[], diff = hash("a")): KnownDifference {
  return { document, optionSet, causes, diff };
}

function record(document: string, optionSet: string, overrides: Partial<CaseRecord> = {}): CaseRecord {
  return { document, optionSet, outcome: "unexpected-difference", failsTheRun: true, diff: hash("b"), ...overrides };
}

describe("the committed known differences", () => {
  test("parse, and name only causes that exist", async () => {
    const known = parseKnown(await readFile(KNOWN_FILE, "utf8"));
    const ids = new Set(CAUSES.map(({ id }) => id));

    expect(known.every(({ causes }) => causes.every((cause) => ids.has(cause)))).toBe(true);
  });
});

describe("parseKnown and formatKnown", () => {
  test("read what they write, sorted, in the layout Prettier keeps", async () => {
    const known = [entry("b.com/1", "default", ["openapi-3.2"]), entry("a.com/1", "enum", ["allof-discriminator"])];
    const text = await formatKnown(known);

    expect(parseKnown(text)).toEqual([known[1], known[0]]);
    expect(await prettier.format(text, { parser: "json" })).toBe(text);
  });

  test.each([
    {
      name: "a cause that doesn't exist",
      known: [entry("a", "default", ["made-up"])],
      message: "names no such cause: made-up",
    },
    {
      name: "no causes",
      known: [entry("a", "default", [])],
      message: "lacks a document, option set, causes or fingerprint",
    },
    { name: "a malformed fingerprint", known: [entry("a", "default", ["openapi-3.2"], "abc")], message: "fingerprint" },
    {
      name: "a case twice",
      known: [entry("a", "default", ["openapi-3.2"]), entry("a", "default", ["allof-discriminator"])],
      message: "a (default) is a known difference twice",
    },
  ])("rejects $name", ({ known, message }) => {
    expect(() => parseKnown(JSON.stringify(known))).toThrow(message);
  });
});

describe("recordCause", () => {
  const records: CaseRecord[] = [
    record("a.com/1", "default"),
    record("a.com/1", "enum", { outcome: "known-difference", failsTheRun: false, diff: hash("c") }),
    record("b.com/1", "default"),
    { document: "c.com/1", optionSet: "default", outcome: "same", failsTheRun: false },
  ];

  test("adds the selected differing cases with their fingerprints", () => {
    const update = recordCause([], records, { cause: "openapi-3.2", documents: ["a.com/1"], optionSets: [] });

    expect(update).toMatchObject({ added: 2, updated: 0, removed: 0 });
    expect(update.known).toEqual([
      entry("a.com/1", "default", ["openapi-3.2"], hash("b")),
      entry("a.com/1", "enum", ["openapi-3.2"], hash("c")),
    ]);
  });

  test("adds a cause to a known case and takes its fingerprint again", () => {
    const known = [entry("b.com/1", "default", ["openapi-3.2"], hash("a"))];
    const update = recordCause(known, records, {
      cause: "allof-discriminator",
      documents: [],
      optionSets: ["default"],
    });

    expect(update).toMatchObject({ added: 1, updated: 1, removed: 0 });
    expect(update.known).toContainEqual(entry("b.com/1", "default", ["allof-discriminator", "openapi-3.2"], hash("b")));
  });

  test("removes known cases that are the same now", () => {
    const known = [entry("c.com/1", "default", ["openapi-3.2"])];
    const update = recordCause(known, records, { cause: "openapi-3.2", documents: ["b.com/1"], optionSets: [] });

    expect(update).toMatchObject({ added: 1, removed: 1 });
    expect(update.known.map(({ document }) => document)).toEqual(["b.com/1"]);
  });

  test("stops on a cause that doesn't exist, or a selection that matches no differing case", () => {
    expect(() => recordCause([], records, { cause: "made-up", documents: [], optionSets: [] })).toThrow(
      "no cause made-up",
    );
    expect(() => recordCause([], records, { cause: "openapi-3.2", documents: ["c.com/1"], optionSets: [] })).toThrow(
      "No differing case",
    );
  });
});
