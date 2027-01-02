import type { CaseResult } from "../run-parity.ts";

/*
 * How a case ends. A case passes only when its output is the same bytes as the reference's, or a known difference
 * whose fingerprint matches (known-differences.ts). Any other difference is unexpected; the type check only labels it,
 * to help triage, and never lets it pass.
 */

/** Every way a case can end, in the order the report lists them. */
export const OUTCOMES = [
  "same",
  "known-difference",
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
  "known-difference": "Different: known and reviewed",
  "unexpected-difference": "Different: unexpected",
  "reference-fails": "Reference fails",
  "candidate-fails": "Candidate fails",
  "both-fail": "Both fail",
  timeout: "Timeout",
  "skipped-external-refs": "Skipped: external references",
  "skipped-changed": "Skipped: document changed",
  "skipped-missing": "Skipped: document missing",
};

/** What the type check says about an unexpected difference, in the order the labels are tried. */
export const DIAGNOSES = [
  "check-timeout",
  "check-failed",
  "candidate-errors",
  "reference-does-not-compile",
  "same-types",
] as const;

export type Diagnosis = (typeof DIAGNOSES)[number];

/** The report's name for each diagnosis. */
export const DIAGNOSIS_LABELS: Readonly<Record<Diagnosis, string>> = {
  "check-timeout": "The type check timed out",
  "check-failed": "The type check failed",
  "candidate-errors": "The candidate's output has type errors",
  "reference-does-not-compile": "Only the reference's output has type errors",
  "same-types": "Same types, different text",
};

/** What the two runs alone decide, before a difference is looked at more closely. */
export type RunOutcome = "same" | "different" | "reference-fails" | "candidate-fails" | "both-fail" | "timeout";

/**
 * Sorts a case by its two runs. A run fails when it exits with anything but 0 or is killed, as by running out of
 * memory; a time limit reached is a timeout. A candidate that fails without running out of time fails the case, even
 * where the reference ran out of time. Two successful runs are the same when their outputs are, after the intended
 * differences are applied to the reference's.
 */
export function runOutcome({ reference, candidate, differences }: CaseResult): RunOutcome {
  const fails = (run: CaseResult["reference"]): boolean => !run.timedOut && run.exitCode !== 0;
  if (fails(candidate)) return fails(reference) ? "both-fail" : "candidate-fails";
  if (reference.timedOut || candidate.timedOut) return "timeout";
  if (fails(reference)) return "reference-fails";
  return differences.length === 0 ? "same" : "different";
}

/** Type errors in each output, when the type check finished. */
export interface ErrorCounts {
  readonly reference: number;
  readonly candidate: number;
}

/** What the type check of a difference found. */
export type CheckFinding =
  | { readonly kind: "timed-out" }
  | { readonly kind: "failed" }
  | {
      readonly kind: "finished";
      readonly errors: ErrorCounts;
      /** Whether every export has the same type (or, for enums and values, the same text) in both outputs. */
      readonly sameTypes: boolean;
    };

/**
 * Labels an unexpected difference from its type check: a check that didn't finish; type errors in the candidate's
 * output; type errors only in the reference's; or the same types in both; or nothing, when the types differ. The
 * compile labels come before the identity one because the checker's types can agree where an output doesn't compile:
 * openapi-typescript writes a property twice in apple.com:sirikit-cloud-media, an error, which resolves to the same
 * type as openapi-typekit's single property.
 */
export function diagnose(finding: CheckFinding): Diagnosis | undefined {
  if (finding.kind === "timed-out") return "check-timeout";
  if (finding.kind === "failed") return "check-failed";
  if (finding.errors.candidate > 0) return "candidate-errors";
  if (finding.errors.reference > 0) return "reference-does-not-compile";
  return finding.sameTypes ? "same-types" : undefined;
}

/**
 * Whether a case fails the run: an unexpected difference; the candidate failing, or running out of time where the
 * reference succeeds; or a document missing or changed, since the corpus must be complete for a run to count.
 */
export function failsTheRun(
  outcome: Outcome,
  result: Pick<CaseResult, "reference" | "candidate"> | undefined,
): boolean {
  switch (outcome) {
    case "unexpected-difference":
    case "candidate-fails":
    case "skipped-missing":
    case "skipped-changed":
      return true;
    case "timeout":
      return (
        result !== undefined &&
        result.candidate.timedOut &&
        !result.reference.timedOut &&
        result.reference.exitCode === 0
      );
    default:
      return false;
  }
}
