import { describe, expect, test } from "vitest";
import { differenceOutcome, failsTheRun, runOutcome } from "../../../parity/compat/classify.ts";
import type { Difference } from "../../../parity/compare.ts";
import type { CliRun } from "../../../parity/run-cli.ts";
import type { CaseResult } from "../../../parity/run-parity.ts";

function run(overrides: Partial<CliRun> = {}): CliRun {
  return {
    exitCode: 0,
    stdout: Buffer.alloc(0),
    stderr: Buffer.alloc(0),
    durationMs: 1,
    timedOut: false,
    ...overrides,
  };
}

function result(reference: Partial<CliRun>, candidate: Partial<CliRun>, differences: Difference[] = []): CaseResult {
  return {
    parityCase: { name: "a", args: [], cwd: "/" },
    reference: run(reference),
    candidate: run(candidate),
    differences,
  };
}

const killed = { exitCode: null };
const timedOut = { exitCode: null, timedOut: true };
const outputDiffers: Difference = { kind: "output", line: 1, reference: "a\n", candidate: "b\n" };

describe("runOutcome", () => {
  test.each([
    { name: "same output", reference: {}, candidate: {}, differences: [], outcome: "same" },
    { name: "different output", reference: {}, candidate: {}, differences: [outputDiffers], outcome: "different" },
    {
      name: "a failing reference",
      reference: { exitCode: 1 },
      candidate: {},
      differences: [],
      outcome: "reference-fails",
    },
    { name: "a killed reference", reference: killed, candidate: {}, differences: [], outcome: "reference-fails" },
    {
      name: "a failing candidate",
      reference: {},
      candidate: { exitCode: 2 },
      differences: [],
      outcome: "candidate-fails",
    },
    { name: "a crashed candidate", reference: {}, candidate: killed, differences: [], outcome: "candidate-fails" },
    { name: "both failing", reference: { exitCode: 1 }, candidate: killed, differences: [], outcome: "both-fail" },
    { name: "a reference timeout", reference: timedOut, candidate: {}, differences: [], outcome: "timeout" },
    {
      name: "a candidate timeout",
      reference: { exitCode: 1 },
      candidate: timedOut,
      differences: [],
      outcome: "timeout",
    },
  ] as const)("sorts $name as $outcome", ({ reference, candidate, differences, outcome }) => {
    expect(runOutcome(result(reference, candidate, [...differences]))).toBe(outcome);
  });
});

describe("differenceOutcome", () => {
  const check = (reference: number, candidate: number, sameTypes = false) => ({
    errors: { reference, candidate },
    sameTypes,
  });

  test("keeps a known difference known, whatever the check found", () => {
    expect(differenceOutcome(check(0, 3), true)).toBe("known-difference");
    expect(differenceOutcome(check(0, 0, true), true)).toBe("known-difference");
    expect(differenceOutcome(undefined, true)).toBe("known-difference");
  });

  test("counts a reference output with more type errors than the candidate's as not compiling", () => {
    expect(differenceOutcome(check(2, 0), false)).toBe("reference-does-not-compile");
    expect(differenceOutcome(check(2, 1), false)).toBe("reference-does-not-compile");
    // A property written twice doesn't compile, though the type the checker makes of it is the candidate's.
    expect(differenceOutcome(check(4, 0, true), false)).toBe("reference-does-not-compile");
  });

  test("counts outputs whose exports all have the same types, and no fewer errors, as differing in text only", () => {
    expect(differenceOutcome(check(0, 0, true), false)).toBe("same-types");
    expect(differenceOutcome(check(2, 2, true), false)).toBe("same-types");
    expect(differenceOutcome(check(0, 1, true), false)).toBe("same-types");
  });

  test("counts anything else as unexpected, including a check that didn't finish", () => {
    expect(differenceOutcome(check(0, 0), false)).toBe("unexpected-difference");
    expect(differenceOutcome(check(1, 1), false)).toBe("unexpected-difference");
    expect(differenceOutcome(check(0, 1), false)).toBe("unexpected-difference");
    expect(differenceOutcome(undefined, false)).toBe("unexpected-difference");
  });
});

describe("failsTheRun", () => {
  test("fails on unexpected differences and candidate failures only", () => {
    expect(failsTheRun("unexpected-difference", undefined)).toBe(true);
    expect(failsTheRun("candidate-fails", undefined)).toBe(true);
    for (const outcome of ["same", "same-types", "known-difference", "reference-does-not-compile"] as const) {
      expect(failsTheRun(outcome, undefined)).toBe(false);
    }
    expect(failsTheRun("reference-fails", undefined)).toBe(false);
    expect(failsTheRun("both-fail", undefined)).toBe(false);
    expect(failsTheRun("skipped-changed", undefined)).toBe(false);
  });

  test("fails when only the candidate times out and the reference succeeded", () => {
    expect(failsTheRun("timeout", result({}, timedOut))).toBe(true);
    expect(failsTheRun("timeout", result({ exitCode: 1 }, timedOut))).toBe(false);
    expect(failsTheRun("timeout", result(timedOut, {}))).toBe(false);
    expect(failsTheRun("timeout", result(timedOut, timedOut))).toBe(false);
  });
});
