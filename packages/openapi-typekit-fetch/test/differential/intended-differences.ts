/*
 * Where this package means to differ from openapi-fetch 0.17.0 on a random case, and why. Each entry is also in
 * docs/differences.md. A difference in behavior is checked with its `check` instead of for equality; a change to what
 * is sent is applied to openapi-fetch's request, and the result compared for equality.
 */

/** What every intended difference names. */
interface Difference<Case> {
  /** The openapi-fetch issue, or a short name when it has none. */
  readonly issue: string;
  /** What this package does instead, and why. */
  readonly reason: string;
  readonly matches: (testCase: Case) => boolean;
}

/** An intended difference in behavior, such as an error where openapi-fetch had none. */
export interface IntendedDifference<Case> extends Difference<Case> {
  /** Checks this package's documented behavior, given both outcomes. */
  readonly check: (ours: unknown, upstream: unknown) => void;
}

/** An intended change to what is sent. Every change a case matches applies, so changes to different parts combine. */
export interface IntendedChange<Case, Sent> extends Difference<Case> {
  /** What openapi-fetch sent, with this package's change. */
  readonly apply: (upstream: Sent, testCase: Case) => Sent;
}

/** What this package should send: what openapi-fetch sent, with every change the case matches. */
export function withIntendedChanges<Case, Sent>(
  changes: readonly IntendedChange<Case, Sent>[],
  upstream: Sent,
  testCase: Case,
): Sent {
  return changes
    .filter((change) => change.matches(testCase))
    .reduce((sent, change) => change.apply(sent, testCase), upstream);
}

/** The first difference a case matches, if any. */
export function intendedDifference<Case>(
  differences: readonly IntendedDifference<Case>[],
  testCase: Case,
): IntendedDifference<Case> | undefined {
  return differences.find((difference) => difference.matches(testCase));
}
