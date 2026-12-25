import { describe, expect, test } from "vitest";
import type { Difference } from "../../parity/compare.ts";
import { formatResult, formatSummary } from "../../parity/report.ts";
import type { CaseResult } from "../../parity/run-parity.ts";
import type { CliRun } from "../../parity/run-cli.ts";

function run(overrides: Partial<CliRun> = {}): CliRun {
  return {
    exitCode: 0,
    stdout: Buffer.alloc(0),
    stderr: Buffer.alloc(0),
    durationMs: 1_250,
    timedOut: false,
    ...overrides,
  };
}

function result(differences: Difference[], candidate: Partial<CliRun> = {}): CaseResult {
  return {
    parityCase: { name: "github-api", args: [], cwd: "/" },
    reference: run(),
    candidate: run({ durationMs: 300, ...candidate }),
    differences,
  };
}

describe("formatResult", () => {
  test("shows a matching case on one line, with timings", () => {
    expect(formatResult(result([]))).toBe("✓ github-api  (reference 1.3 s, candidate 0.3 s)");
  });

  test("shows the exit codes and the first differing line, with visible line endings", () => {
    const text = formatResult(
      result(
        [
          { kind: "exit-code", reference: 0, candidate: 1 },
          { kind: "output", line: 12, reference: "export interface paths {\n", candidate: undefined },
        ],
        { exitCode: 1, stderr: Buffer.from("Error: unsupported\n") },
      ),
    );

    expect(text).toBe(
      [
        "✗ github-api  (reference 1.3 s, candidate 0.3 s)",
        "    exit code: reference 0, candidate 1",
        "    output differs at line 12:",
        '      reference: "export interface paths {\\n"',
        "      candidate: (end of output)",
        "    candidate stderr:",
        "      Error: unsupported",
      ].join("\n"),
    );
  });

  test("shows a file that differs or that one run didn't write", () => {
    const text = formatResult(
      result([
        { kind: "file", path: "output/a.ts", line: 3, reference: "a\n", candidate: "b\n" },
        { kind: "missing-file", path: "output/b.ts", missingFrom: "candidate" },
      ]),
    );
    expect(text).toBe(
      [
        "✗ github-api  (reference 1.3 s, candidate 0.3 s)",
        "    output/a.ts differs at line 3:",
        '      reference: "a\\n"',
        '      candidate: "b\\n"',
        "    output/b.ts: not written by the candidate",
      ].join("\n"),
    );
  });

  test("shows which run timed out", () => {
    expect(formatResult(result([{ kind: "timeout", reference: false, candidate: true }], { exitCode: null }))).toBe(
      ["✗ github-api  (reference 1.3 s, candidate 0.3 s)", "    timed out: candidate"].join("\n"),
    );
  });

  test("shortens long lines and long standard error", () => {
    const stderr = Array.from({ length: 12 }, (_, index) => `line ${String(index + 1)}`).join("\n");
    const text = formatResult(
      result([{ kind: "output", line: 1, reference: `${"a".repeat(200)}\n`, candidate: "b\n" }], {
        exitCode: 2,
        stderr: Buffer.from(stderr),
      }),
    );
    const lines = text.split("\n");

    expect(lines[2]).toBe(`      reference: "${"a".repeat(149)}…`);
    expect(lines.slice(4)).toEqual([
      "    candidate stderr:",
      ...Array.from({ length: 10 }, (_, index) => `      line ${String(index + 1)}`),
      "      … 2 more lines",
    ]);
  });
});

describe("formatSummary", () => {
  test("counts identical and different cases", () => {
    expect(formatSummary([result([]), result([{ kind: "exit-code", reference: 0, candidate: 1 }])])).toBe(
      "2 cases: 1 identical, 1 different.",
    );
  });

  test("uses the singular for one case", () => {
    expect(formatSummary([result([])])).toBe("1 case: 1 identical, 0 different.");
  });
});

describe("intended differences", () => {
  const intendedCase = { name: "spec-array-length", args: [], cwd: "/", intendedDifference: "a fixed upstream bug" };
  const outputDifference: Difference = { kind: "output", line: 3, reference: "a\n", candidate: "b\n" };

  test("shows a case that differs only in output, as its case allows, with the reason", () => {
    const text = formatResult({ ...result([outputDifference]), parityCase: intendedCase });

    expect(text.split("\n").slice(0, 3)).toEqual([
      "≈ spec-array-length  (reference 1.3 s, candidate 0.3 s)",
      "    intended: a fixed upstream bug",
      "    output differs at line 3:",
    ]);
  });

  test("still counts a different exit code as a difference", () => {
    const failing = { ...result([{ kind: "exit-code", reference: 0, candidate: 1 }]), parityCase: intendedCase };

    expect(formatResult(failing)).toMatch(/^✗ /);
    expect(formatSummary([failing])).toBe("1 case: 0 identical, 1 different.");
  });

  test("counts intended differences on their own", () => {
    expect(formatSummary([result([]), { ...result([outputDifference]), parityCase: intendedCase }])).toBe(
      "2 cases: 1 identical, 1 different as intended, 0 different.",
    );
  });
});
