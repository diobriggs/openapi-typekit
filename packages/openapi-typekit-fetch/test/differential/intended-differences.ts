/*
 * Where this package means to differ from openapi-fetch 0.17.0 on a random case, and why. Each entry is also in
 * docs/differences.md. A case that matches an entry is checked with its `check`, for the documented behavior, instead
 * of for equality.
 */

/** One intended difference for a kind of random case. */
export interface IntendedDifference<Case> {
  /** The openapi-fetch issue, or a short name when it has none. */
  readonly issue: string;
  /** What this package does instead, and why. */
  readonly reason: string;
  readonly matches: (testCase: Case) => boolean;
  /** Checks this package's documented behavior, given both outcomes and the case. */
  readonly check: (ours: unknown, upstream: unknown, testCase: Case) => void;
}

/** The first difference a case matches, if any. */
export function intendedDifference<Case>(
  differences: readonly IntendedDifference<Case>[],
  testCase: Case,
): IntendedDifference<Case> | undefined {
  return differences.find((difference) => difference.matches(testCase));
}
