import type { CaseResult } from "../run-parity.ts";

/** Every way a case can end, in the order the report lists them. */
export const OUTCOMES = [
  "same",
  "same-types",
  "known-difference",
  "reference-does-not-compile",
  "unexpected-difference",
  "reference-fails",
  "candidate-fails",
  "both-fail",
  "timeout",
  "skipped-external-refs",
  "skipped-changed",
  "skipped-missing",
] as const;

export type Outcome = (typeof OUTCOMES)[number];

/** The report's name for each outcome. */
export const OUTCOME_LABELS: Readonly<Record<Outcome, string>> = {
  same: "Same bytes",
  "same-types": "Same types, different text",
  "known-difference": "Different: known and reviewed",
  "reference-does-not-compile": "Different: reference output doesn't compile",
  "unexpected-difference": "Different: unexpected",
  "reference-fails": "Reference fails",
  "candidate-fails": "Candidate fails",
  "both-fail": "Both fail",
  timeout: "Timeout",
  "skipped-external-refs": "Skipped: external references",
  "skipped-changed": "Skipped: document changed",
  "skipped-missing": "Skipped: document missing",
};

/** What the two runs alone decide, before a difference is looked at more closely. */
export type RunOutcome = "same" | "different" | "reference-fails" | "candidate-fails" | "both-fail" | "timeout";

/**
 * Sorts a case by its two runs. A run fails when it exits with anything but 0 or is killed, as by running out of
 * memory; a time limit reached on either side is a timeout. Two successful runs are the same when their outputs are,
 * after the intended differences are applied to the reference's.
 */
export function runOutcome({ reference, candidate, differences }: CaseResult): RunOutcome {
  if (reference.timedOut || candidate.timedOut) return "timeout";
  const referenceFails = reference.exitCode !== 0;
  const candidateFails = candidate.exitCode !== 0;
  if (referenceFails && candidateFails) return "both-fail";
  if (referenceFails) return "reference-fails";
  if (candidateFails) return "candidate-fails";
  return differences.length === 0 ? "same" : "different";
}

/** Type errors in each output, when the type check finished. */
export interface ErrorCounts {
  readonly reference: number;
  readonly candidate: number;
}

/** What the type check found, when it finished. */
export interface CheckResult {
  readonly errors: ErrorCounts;
  /** Whether every export has the same type (or, for enums and values, the same text) in both outputs. */
  readonly sameTypes: boolean;
}

/**
 * Sorts a difference that isn't known. When the reference's output has type errors and the candidate's has fewer or
 * none, the reference's output doesn't compile. Otherwise, when every export has the same type in both outputs, only
 * the text differs. Anything else, including a difference whose check didn't finish, is unexpected.
 *
 * The compile check comes first because the types the checker makes can agree where one output doesn't compile:
 * openapi-typescript writes a property twice in apple.com:sirikit-cloud-media, which TypeScript reports as an error,
 * yet the duplicate resolves to the same type as openapi-typekit's single property.
 */
export function differenceOutcome(
  check: CheckResult | undefined,
): "same-types" | "reference-does-not-compile" | "unexpected-difference" {
  if (check === undefined) return "unexpected-difference";
  const { reference, candidate } = check.errors;
  if (reference > 0 && candidate < reference) return "reference-does-not-compile";
  return check.sameTypes ? "same-types" : "unexpected-difference";
}

/**
 * Whether a case fails the run: an unexpected difference, or the candidate failing or running out of time where the
 * reference succeeds.
 */
export function failsTheRun(
  outcome: Outcome,
  result: Pick<CaseResult, "reference" | "candidate"> | undefined,
): boolean {
  if (outcome === "unexpected-difference" || outcome === "candidate-fails") return true;
  if (outcome !== "timeout" || result === undefined) return false;
  const { reference, candidate } = result;
  return candidate.timedOut && !reference.timedOut && reference.exitCode === 0;
}
