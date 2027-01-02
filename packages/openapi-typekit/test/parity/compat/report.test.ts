import { describe, expect, test } from "vitest";
import { formatFacts, formatOptionSetTable, formatReport, formatSummaryTable } from "../../../parity/compat/report.ts";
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
        detail: excerpt,
      }),
    ),
    ...optionSets.map(({ name }) =>
      record("spotify.com/1.0.0", name, { outcome: "skipped-external-refs", detail: "../policies.yaml" }),
    ),
  ],
};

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
      "| Option set | Same bytes | Same types | Known | Reference doesn't compile | Unexpected | Reference fails | Candidate fails | Both fail | Timeout | Skipped |",
      "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
      "| `default` | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 1 |",
      "| `enum` | 0 | 0 | 0 | 0 | 1 | 0 | 1 | 0 | 0 | 1 |",
    ]);
  });
});

describe("formatFacts", () => {
  test("says what ran, against what, and how long it took", () => {
    const facts = formatFacts(results);

    expect(facts).toContain("- **Documents:** 3: 2 from APIs.guru's directory and 1 curated, pinned 2027-01-02");
    expect(facts).toContain("- **Candidate:** `dist/cli.js`, version 2.0.1");
    expect(facts).toContain(
      "- **Run:** 2027-01-03, 2 shards of 4 jobs, the longest 11.0 min, 6.0 min of runs and checks in all",
    );
  });
});

describe("formatReport", () => {
  const report = formatReport(results, [
    { document: "a.com/1", optionSet: "default", reason: "stale" },
    { document: "elsewhere.com/1", optionSet: "default", reason: "not in this run" },
  ]);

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

  test("lists known differences that matched no case the run covered", () => {
    expect(report).toContain("- `a.com/1`, `default`: stale");
    expect(report).not.toContain("not in this run");
  });

  test("says None. for an outcome no case had", () => {
    expect(report).toContain("## Timeouts (0)\n\nNone.");
  });
});
