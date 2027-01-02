import { describe, expect, test } from "vitest";
import {
  formatCauseTable,
  formatFacts,
  formatOptionSetTable,
  formatReport,
  formatSummaryTable,
} from "../../../parity/compat/report.ts";
import type { RunResults } from "../../../parity/compat/results.ts";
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
    seconds: { reference: 30, candidate: 30 },
    ...overrides,
  };
}

const excerpt = "@@ line 3 @@\n- a?: string;\n+ a: string;";
const results: RunResults = {
  built: "2027-01-02",
  documents: { "apis-guru": 2, curated: 1 },
  optionSets,
  reference: "openapi-typescript 7.13.0",
  referenceFlags: ["--default-non-nullable=false"],
  candidate: { file: "dist/cli.js", version: "2.0.1" },
  commit: "abc123",
  date: "2027-01-03",
  jobs: 4,
  shards: [
    { index: 1, count: 2, seconds: { preparation: 3, total: 600 } },
    { index: 2, count: 2, seconds: { preparation: 3, total: 660 } },
  ],
  records: [
    record("a.com/1", "default"),
    record("a.com/1", "enum", { outcome: "candidate-fails", failsTheRun: true, detail: "Error: `boom` | here" }),
    ...optionSets.map(({ name }) =>
      record("b.com/1", name, {
        outcome: "unexpected-difference",
        failsTheRun: true,
        typeErrors: { reference: 0, candidate: 0 },
        differingExports: ["components"],
        ...(name === "enum" ? { diagnosis: "same-types" as const } : {}),
        detail: excerpt,
      }),
    ),
    ...optionSets.map(({ name }) =>
      record("spotify.com/1.0.0", name, { outcome: "skipped-external-refs", detail: "../policies.yaml" }),
    ),
  ],
  defaultFlags: [
    { document: "a.com/1", outcome: "optional-markers", optionalProperties: 3 },
    { document: "b.com/1", outcome: "different" },
    { document: "c.com/1", outcome: "optional-markers", optionalProperties: 12 },
    { document: "d.com/1", outcome: "same" },
    { document: "spotify.com/1.0.0", outcome: "skipped" },
  ],
};

const knownCase = (document: string, optionSet: string, causes: string[]): CaseRecord =>
  record(document, optionSet, { outcome: "known-difference", diff: "0".repeat(64), causes });

describe("formatSummaryTable", () => {
  test("counts each outcome over every option set, with its share, zeros included", () => {
    const table = formatSummaryTable(results).split("\n");

    expect(table[0]).toBe("| Outcome | Cases | Share |");
    expect(table).toContain("| Same bytes | 1 | 16.67% |");
    expect(table).toContain("| Different: unexpected | 2 | 33.33% |");
    expect(table).toContain("| Timeout | 0 | 0.00% |");
    expect(table.at(-1)).toBe("| **All** | 6 | 100% |");
  });
});

describe("formatOptionSetTable", () => {
  test("counts each option set's outcomes in a row, skipped cases together", () => {
    expect(formatOptionSetTable(results).split("\n")).toEqual([
      "| Option set | Same bytes | Known | Unexpected | Reference fails | Candidate fails | Both fail | Timeout | Skipped |",
      "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
      "| `default` | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 1 |",
      "| `enum` | 0 | 0 | 1 | 0 | 1 | 0 | 0 | 1 |",
    ]);
  });
});

describe("formatFacts", () => {
  test("says what ran, against what, and how long it took", () => {
    const facts = formatFacts(results);

    expect(facts).toContain("- **Documents:** 3: 2 from APIs.guru's directory and 1 curated, pinned 2027-01-02");
    expect(facts).toContain("- **Candidate:** `dist/cli.js`, version 2.0.1");
    expect(facts).toContain(
      "- **Reference:** openapi-typescript 7.13.0, with `--default-non-nullable=false`, as openapi-typekit 2 always behaves",
    );
    expect(facts).toContain(
      "- **Run:** 2027-01-03, 2 shards of 4 jobs, the longest 11.0 min, 6.0 min of runs and checks in all",
    );
  });
});

describe("formatCauseTable", () => {
  test("counts the known cases and documents of each cause, linked, a case with two causes under both", () => {
    const table = formatCauseTable({
      records: [
        knownCase("a.com/1", "default", ["allof-discriminator", "openapi-3.2"]),
        knownCase("a.com/1", "enum", ["allof-discriminator"]),
        knownCase("b.com/1", "default", ["allof-discriminator"]),
      ],
    }).split("\n");

    expect(table[0]).toBe("| Known differences by cause | Cases | Documents |");
    expect(table).toContain(
      "| [Discriminator inherited through allOf](https://github.com/diobriggs/openapi-typekit/blob/main/packages/openapi-typekit/docs/differences.md#bugs-fixed) | 3 | 2 |",
    );
    expect(table).toContainEqual(expect.stringMatching(/^\| \[OpenAPI 3\.2 additions\]\(.+\) \| 1 \| 1 \|$/));
    expect(table).toContainEqual(expect.stringMatching(/^\| \[--array-length tuple lengths\]\(.+\) \| 0 \| 0 \|$/));
  });
});

describe("formatReport", () => {
  const report = formatReport(
    { ...results, records: [...results.records, knownCase("e.com/1", "default", ["openapi-3.2"])] },
    [
      {
        document: "a.com/1",
        optionSet: "default",
        causes: ["openapi-3.2"],
        diff: "1".repeat(64),
        firstDifference: { line: 1 },
      },
      {
        document: "elsewhere.com/1",
        optionSet: "default",
        causes: ["openapi-3.2"],
        diff: "1".repeat(64),
        firstDifference: { line: 1 },
      },
      {
        document: "e.com/1",
        optionSet: "default",
        causes: ["openapi-3.2"],
        diff: "0".repeat(64),
        firstDifference: { line: 1 },
      },
    ],
  );

  test("says plainly which flag the reference runs with", () => {
    expect(report).toContain(
      "openapi-typescript runs with `--default-non-nullable=false`, as openapi-typekit 2 always behaves",
    );
  });

  test("lists known differences with their causes, and explains each cause", () => {
    expect(report).toContain("| `e.com/1` | `default` | OpenAPI 3.2 additions |");
    expect(report).toContain("- **OpenAPI 3.2 additions** (`openapi-3.2`): An OpenAPI 3.2 document gets");
  });

  test("reports the comparison with openapi-typescript's defaults, with examples", () => {
    expect(report).toContain("## With openapi-typescript's default flags");
    expect(report).toContain("| Same, apart from the header | 1 |");
    expect(report).toContain(
      "| Differ only in optional markers: a property with a default that isn't in `required` | 2 |",
    );
    expect(report).toContain("| Differ in other ways too | 1 |");
    expect(report).toContain(
      "Documents that differ only in optional markers include `c.com/1` (12 properties), `a.com/1` (3 properties).",
    );
  });

  test("leaves the default-flags section out of a run that didn't make the comparison", () => {
    expect(formatReport({ ...results, defaultFlags: [] }, [])).not.toContain("default flags");
  });

  test("counts the unexpected differences by diagnosis in the summary", () => {
    expect(report).toContain("| Same types, different text | 1 |");
    expect(report).toContain("| Both compile, with different types | 1 |");
    expect(report).toContain("| The candidate's output has type errors | 0 |");
  });

  test("lists a document's difference once, with every option set, the exports and the first set's excerpt", () => {
    expect(report).toContain(
      [
        "## Unexpected differences (2)",
        "",
        "### `b.com/1`",
        "",
        "Option sets: `default`, `enum`. The first one's:",
        "",
        "Type errors: reference 0, candidate 0. Exports whose types differ: `components`.",
        "",
        "```diff",
        excerpt,
        "```",
      ].join("\n"),
    );
  });

  test("quotes errors so backticks and pipes can't break the page", () => {
    expect(report).toContain(["```text", "Error: `boom` | here", "```"].join("\n"));
  });

  test("lists each skipped document once", () => {
    expect(report).toContain("| `spotify.com/1.0.0` | Skipped: external references | `../policies.yaml` |");
    expect(report.match(/spotify\.com/g)).toHaveLength(1);
  });

  test("lists known differences that no longer match a case the run covered", () => {
    expect(report).toContain("- `a.com/1`, `default`: OpenAPI 3.2 additions");
    expect(report).not.toContain("elsewhere.com");
  });

  test("says None. for an outcome no case had", () => {
    expect(report).toContain("## Timeouts (0)\n\nNone.");
  });
});
