import { describe, expect, test } from "vitest";
import { compareRuns, firstDifferingLine } from "../../parity/compare.ts";
import type { CliRun } from "../../parity/run-cli.ts";

function run(stdout: string, overrides: Partial<CliRun> = {}): CliRun {
  return {
    exitCode: 0,
    stdout: Buffer.from(stdout),
    stderr: Buffer.alloc(0),
    durationMs: 1,
    timedOut: false,
    ...overrides,
  };
}

describe("firstDifferingLine", () => {
  test("returns undefined when the outputs are identical", () => {
    expect(firstDifferingLine(Buffer.from("a\nb\n"), Buffer.from("a\nb\n"))).toBeUndefined();
  });

  test("returns the first line that differs, as each output has it", () => {
    expect(firstDifferingLine(Buffer.from("a\nb\nc\n"), Buffer.from("a\nB\nc\n"))).toEqual({
      line: 2,
      reference: "b\n",
      candidate: "B\n",
    });
  });

  test("finds a difference on the first line", () => {
    expect(firstDifferingLine(Buffer.from("a\n"), Buffer.from("b\n"))).toEqual({
      line: 1,
      reference: "a\n",
      candidate: "b\n",
    });
  });

  test("marks the output that ended early", () => {
    expect(firstDifferingLine(Buffer.from("a\nb\n"), Buffer.from("a\n"))).toEqual({
      line: 2,
      reference: "b\n",
      candidate: undefined,
    });
  });

  test("keeps line endings, so a missing final newline shows", () => {
    expect(firstDifferingLine(Buffer.from("a\n"), Buffer.from("a"))).toEqual({
      line: 1,
      reference: "a\n",
      candidate: "a",
    });
  });

  test("returns whole lines when the difference is inside a multi-byte character", () => {
    expect(firstDifferingLine(Buffer.from("x\né\n"), Buffer.from("x\nè\n"))).toEqual({
      line: 2,
      reference: "é\n",
      candidate: "è\n",
    });
  });
});

describe("compareRuns", () => {
  test("finds nothing when the exit code and output match", () => {
    expect(compareRuns(run("a\n"), run("a\n"))).toEqual([]);
  });

  test("does not compare standard error", () => {
    expect(compareRuns(run("a\n", { stderr: Buffer.from("warning\n") }), run("a\n"))).toEqual([]);
  });

  test("reports a different exit code", () => {
    expect(compareRuns(run(""), run("", { exitCode: 1 }))).toEqual([{ kind: "exit-code", reference: 0, candidate: 1 }]);
  });

  test("reports different output", () => {
    expect(compareRuns(run("a\n"), run("b\n"))).toEqual([
      { kind: "output", line: 1, reference: "a\n", candidate: "b\n" },
    ]);
  });

  test("reports the exit code and the output when both differ", () => {
    expect(compareRuns(run("a\n"), run("", { exitCode: 1 }))).toEqual([
      { kind: "exit-code", reference: 0, candidate: 1 },
      { kind: "output", line: 1, reference: "a\n", candidate: undefined },
    ]);
  });

  test("compares the files a case writes instead of standard output, which holds timings", () => {
    const files = (content: string | undefined) =>
      new Map([["out/a.ts", content === undefined ? undefined : Buffer.from(content)]]);
    expect(compareRuns(run("took 1s\n", { files: files("a\n") }), run("took 2s\n", { files: files("a\n") }))).toEqual(
      [],
    );
    expect(compareRuns(run("", { files: files("a\n") }), run("", { files: files("b\n") }))).toEqual([
      { kind: "file", path: "out/a.ts", line: 1, reference: "a\n", candidate: "b\n" },
    ]);
    expect(compareRuns(run("", { files: files("a\n") }), run("", { files: files(undefined) }))).toEqual([
      { kind: "missing-file", path: "out/a.ts", missingFrom: "candidate" },
    ]);
    expect(compareRuns(run("", { files: files(undefined) }), run("", { files: files(undefined) }))).toEqual([]);
  });

  test("reports only the timeout when a run was stopped", () => {
    expect(compareRuns(run("a\n"), run("", { exitCode: null, timedOut: true }))).toEqual([
      { kind: "timeout", reference: false, candidate: true },
    ]);
  });
});
