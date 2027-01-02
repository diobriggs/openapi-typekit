import { describe, expect, test } from "vitest";
import {
  countOutcomes,
  failed,
  formatResults,
  mergeResults,
  parseResults,
  ResultsError,
  type RunResults,
} from "../../../parity/compat/results.ts";
import type { CaseRecord } from "../../../parity/compat/run-case.ts";

const optionSets = [
  { name: "default", flags: [] },
  { name: "enum", flags: ["--enum"] },
];

function record(document: string, optionSet: string, overrides: Partial<CaseRecord> = {}): CaseRecord {
  return {
    document,
    optionSet,
    outcome: "same",
    failsTheRun: false,
    seconds: { reference: 1, candidate: 0.5 },
    ...overrides,
  };
}

function results(index: number, count: number, records: CaseRecord[]): RunResults {
  return {
    built: "2027-01-02",
    documents: { "apis-guru": 2, curated: 1 },
    optionSets,
    reference: "openapi-typescript 7.13.0",
    referenceFlags: ["--default-non-nullable=false"],
    candidate: { file: "dist/cli.js", version: "2.0.1" },
    commit: "abc123",
    date: "2027-01-03",
    jobs: 4,
    shards: [{ index, count, seconds: { preparation: 3, total: 600 } }],
    records,
    defaultFlags: [],
  };
}

const unexpected = record("b", "enum", {
  outcome: "unexpected-difference",
  failsTheRun: true,
  seconds: { reference: 1, candidate: 0.5, check: 2 },
  typeErrors: { reference: 0, candidate: 0 },
  differingExports: ["components"],
  diff: "f".repeat(64),
  firstDifference: { line: 3, reference: "a?: string;", candidate: "a: string;" },
  diagnosis: "same-types",
  detail: "@@ line 3 @@",
});
const known = record("c", "default", { outcome: "known-difference", diff: "e".repeat(64), causes: ["openapi-3.2"] });

describe("formatResults and parseResults", () => {
  test("read back what a run writes, with whether it failed and the counts ahead of the cases", () => {
    const written = {
      ...results(1, 1, [
        record("b", "default"),
        unexpected,
        record("a", "enum", { outcome: "skipped-missing", failsTheRun: false, detail: "HTTP 404" }),
      ]),
      defaultFlags: [
        { document: "b", outcome: "optional-markers", optionalProperties: 2 },
        { document: "a", outcome: "skipped" },
      ] as const,
    };
    const text = formatResults(written);
    const json = JSON.parse(text) as { failed: boolean; counts: Record<string, Record<string, number>> };

    expect(json.failed).toBe(true);
    expect(json.counts.enum?.["unexpected-difference"]).toBe(1);
    expect(parseResults(text)).toEqual({
      ...written,
      records: [written.records[2], written.records[0], written.records[1]],
      defaultFlags: [written.defaultFlags[1], written.defaultFlags[0]],
    });
  });

  test.each([
    { name: "a non-object", text: "[]" },
    { name: "missing facts", text: "{}" },
    {
      name: "an unknown outcome",
      text: formatResults(results(1, 1, [record("a", "default")])).replace('"outcome": "same"', '"outcome": "odd"'),
    },
    {
      name: "a malformed first differing line",
      text: formatResults(results(1, 1, [unexpected])).replace('"line": 3', '"line": "3"'),
    },
  ])("rejects $name", ({ text }) => {
    expect(() => parseResults(text)).toThrow(ResultsError);
  });
});

describe("mergeResults", () => {
  test("joins every shard's cases, comparisons with default flags and timings", () => {
    const merged = mergeResults([
      { ...results(2, 2, [unexpected]), defaultFlags: [{ document: "b", outcome: "same" }] },
      results(1, 2, [record("a", "default"), known]),
    ]);

    expect(merged.shards.map(({ index }) => index)).toEqual([1, 2]);
    expect(merged.records).toHaveLength(3);
    expect(merged.defaultFlags).toEqual([{ document: "b", outcome: "same" }]);
    expect(failed(merged)).toBe(true);
  });

  test("stops on a missing shard, a shard twice, or a case twice", () => {
    expect(() => mergeResults([results(1, 3, []), results(3, 3, [])])).toThrow(
      "don't cover every shard once: got 1/3, 3/3",
    );
    expect(() => mergeResults([results(1, 2, []), results(1, 2, [])])).toThrow("don't cover every shard once");
    expect(() => mergeResults([results(1, 2, [record("a", "enum")]), results(2, 2, [record("a", "enum")])])).toThrow(
      "have a with enum twice",
    );
    expect(() =>
      mergeResults([
        { ...results(1, 2, []), defaultFlags: [{ document: "a", outcome: "same" }] },
        { ...results(2, 2, []), defaultFlags: [{ document: "a", outcome: "same" }] },
      ]),
    ).toThrow("have a with openapi-typescript-defaults twice");
    expect(() => mergeResults([])).toThrow("no shard results to merge");
  });

  test("stops on shards from different runs", () => {
    expect(() => mergeResults([results(1, 2, []), { ...results(2, 2, []), commit: "def456" }])).toThrow(
      "come from different runs",
    );
  });
});

describe("countOutcomes", () => {
  test("counts each option set's outcomes, every outcome included", () => {
    const counts = countOutcomes([record("a", "default"), unexpected], optionSets);

    expect(counts.get("default")?.get("same")).toBe(1);
    expect(counts.get("enum")?.get("unexpected-difference")).toBe(1);
    expect(counts.get("enum")?.get("timeout")).toBe(0);
  });

  test("stops on a case from an option set the run doesn't have", () => {
    expect(() => countOutcomes([record("a", "immutable")], optionSets)).toThrow("unknown option set: immutable");
  });
});
