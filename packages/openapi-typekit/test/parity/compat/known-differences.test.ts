import { readFile } from "node:fs/promises";
import * as prettier from "prettier";
import { describe, expect, test } from "vitest";
import { CAUSES } from "../../../parity/compat/causes.ts";
import {
  formatKnown,
  KNOWN_FILE,
  type KnownDifference,
  parseKnown,
  updateKnown,
} from "../../../parity/compat/known-differences.ts";
import type { CaseRecord } from "../../../parity/compat/run-case.ts";

const hash = (digit: string): string => digit.repeat(64);

const line = (text: string) => ({ line: 3, reference: "a?: string;", candidate: text });

function entry(document: string, optionSet: string, causes: string[], diff = hash("a")): KnownDifference {
  return { document, optionSet, causes, diff, firstDifference: line("a: string;") };
}

function record(document: string, optionSet: string, overrides: Partial<CaseRecord> = {}): CaseRecord {
  return {
    document,
    optionSet,
    outcome: "unexpected-difference",
    failsTheRun: true,
    diff: hash("b"),
    firstDifference: line("a: number;"),
    ...overrides,
  };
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
    expect(await prettier.format(text, { parser: "json", printWidth: 120 })).toBe(text);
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
      name: "no first differing line",
      known: [{ document: "a", optionSet: "default", causes: ["openapi-3.2"], diff: hash("a") }],
      message: "a (default) has no first differing line",
    },
    {
      name: "a case twice",
      known: [entry("a", "default", ["openapi-3.2"]), entry("a", "default", ["allof-discriminator"])],
      message: "a (default) is a known difference twice",
    },
  ])("rejects $name", ({ known, message }) => {
    expect(() => parseKnown(JSON.stringify(known))).toThrow(message);
  });
});

describe("updateKnown", () => {
  const records: CaseRecord[] = [
    record("a.com/1", "default"),
    record("a.com/1", "enum", { outcome: "known-difference", failsTheRun: false, diff: hash("c") }),
    record("b.com/1", "default"),
    { document: "c.com/1", optionSet: "default", outcome: "same", failsTheRun: false },
    record("d.com/1", "default", { outcome: "candidate-fails" }),
  ];

  test("records a cause for the selected differing cases, with their fingerprints and first differing lines", () => {
    const update = updateKnown([], records, { cause: "openapi-3.2" }, { documents: ["a.com/1"], optionSets: [] });

    expect(update).toMatchObject({ added: 2, updated: 0, removed: 0 });
    expect(update.known).toEqual([
      { ...entry("a.com/1", "default", ["openapi-3.2"], hash("b")), firstDifference: line("a: number;") },
      { ...entry("a.com/1", "enum", ["openapi-3.2"], hash("c")), firstDifference: line("a: number;") },
    ]);
  });

  test("adds a cause to a known case and takes its fingerprint again", () => {
    const known = [entry("b.com/1", "default", ["openapi-3.2"])];
    const update = updateKnown(
      known,
      records,
      { cause: "allof-discriminator" },
      { documents: [], optionSets: ["default"] },
    );

    expect(update).toMatchObject({ added: 1, updated: 1 });
    expect(update.known).toContainEqual({
      ...entry("b.com/1", "default", ["allof-discriminator", "openapi-3.2"], hash("b")),
      firstDifference: line("a: number;"),
    });
  });

  test("refreshes only known cases, keeping their causes", () => {
    const known = [entry("b.com/1", "default", ["allof-discriminator"])];
    const update = updateKnown(
      known,
      records,
      { refresh: true },
      { documents: ["a.com/1", "b.com/1"], optionSets: [] },
    );

    expect(update).toMatchObject({ added: 0, updated: 1, removed: 0 });
    expect(update.known).toEqual([
      { ...entry("b.com/1", "default", ["allof-discriminator"], hash("b")), firstDifference: line("a: number;") },
    ]);
  });

  test("never takes a case that doesn't differ, such as a failing candidate", () => {
    expect(() =>
      updateKnown([], records, { cause: "openapi-3.2" }, { documents: ["d.com/1"], optionSets: [] }),
    ).toThrow("No differing case");
  });

  test("removes selected known cases that are the same now, and keeps the others", () => {
    const known = [entry("c.com/1", "default", ["openapi-3.2"]), entry("z.com/1", "default", ["openapi-3.2"])];
    const update = updateKnown(known, records, { refresh: true }, { documents: ["c.com/1"], optionSets: [] });

    expect(update).toMatchObject({ removed: 1 });
    expect(update.known.map(({ document }) => document)).toEqual(["z.com/1"]);
  });

  test("stops without a selection, on a cause that doesn't exist, or when nothing matches", () => {
    expect(() => updateKnown([], records, { cause: "openapi-3.2" }, { documents: [], optionSets: [] })).toThrow(
      "Name the cases to update",
    );
    expect(() => updateKnown([], records, { cause: "made-up" }, { documents: ["a.com/1"], optionSets: [] })).toThrow(
      "no cause made-up",
    );
    expect(() => updateKnown([], records, { refresh: true }, { documents: ["a.com/1"], optionSets: [] })).toThrow(
      "No known case",
    );
  });
});
