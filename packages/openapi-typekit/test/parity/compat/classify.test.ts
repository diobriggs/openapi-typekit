import { describe, expect, test } from "vitest";
import { diagnose, failsTheRun, runOutcome } from "../../../parity/compat/classify.ts";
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
    {
      name: "a failing candidate where the reference ran out of time",
      reference: timedOut,
      candidate: { exitCode: 1 },
      differences: [],
      outcome: "candidate-fails",
    },
  ] as const)("sorts $name as $outcome", ({ reference, candidate, differences, outcome }) => {
    expect(runOutcome(result(reference, candidate, [...differences]))).toBe(outcome);
  });
});

describe("diagnose", () => {
  const finished = (reference: number, candidate: number, sameTypes = false) =>
    ({ kind: "finished", errors: { reference, candidate }, sameTypes }) as const;

  test("labels a check that didn't finish", () => {
    expect(diagnose({ kind: "timed-out" })).toBe("check-timeout");
    expect(diagnose({ kind: "failed" })).toBe("check-failed");
  });

  test("labels any type error in the candidate's output first, whatever the reference's", () => {
    expect(diagnose(finished(0, 1))).toBe("candidate-errors");
    expect(diagnose(finished(3, 1))).toBe("candidate-errors");
    expect(diagnose(finished(0, 1, true))).toBe("candidate-errors");
  });

  test("labels type errors only in the reference's output before the same types, which a duplicate can hide", () => {
    expect(diagnose(finished(2, 0))).toBe("reference-does-not-compile");
    expect(diagnose(finished(4, 0, true))).toBe("reference-does-not-compile");
  });

  test("labels the same types in two outputs without errors, and nothing when the types differ", () => {
    expect(diagnose(finished(0, 0, true))).toBe("same-types");
    expect(diagnose(finished(0, 0))).toBeUndefined();
  });
});

describe("failsTheRun", () => {
  test("fails on unexpected differences, candidate failures, and missing or changed documents", () => {
    for (const outcome of ["unexpected-difference", "candidate-fails", "skipped-missing", "skipped-changed"] as const) {
      expect(failsTheRun(outcome, undefined)).toBe(true);
    }
  });

  test("passes the same bytes and known differences, and doesn't fail on the reference's failures or skips", () => {
    for (const outcome of [
      "same",
      "known-difference",
      "reference-fails",
      "both-fail",
      "skipped-external-refs",
    ] as const) {
      expect(failsTheRun(outcome, undefined)).toBe(false);
    }
  });

  test("fails when only the candidate times out and the reference succeeded", () => {
    expect(failsTheRun("timeout", result({}, timedOut))).toBe(true);
    expect(failsTheRun("timeout", result({ exitCode: 1 }, timedOut))).toBe(false);
    expect(failsTheRun("timeout", result(timedOut, {}))).toBe(false);
    expect(failsTheRun("timeout", result(timedOut, timedOut))).toBe(false);
  });
});
