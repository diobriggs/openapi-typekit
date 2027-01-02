/*
 * Differences from openapi-typescript 7.13.0 on real-world documents that have been reviewed and accepted, each with
 * its reason: an openapi-typescript bug this tool fixes, as in the differences docs. A difference listed here counts as
 * known instead of unexpected, so add one only after reviewing its diff, and remove it once it no longer occurs (the
 * report lists entries that matched nothing).
 */

export interface KnownDifference {
  /** The manifest id, such as `ably.net:control/1.0.14`. */
  readonly document: string;
  /** The option set's name, such as `default`. */
  readonly optionSet: string;
  readonly reason: string;
}

export const KNOWN_DIFFERENCES: readonly KnownDifference[] = [];

/** The known difference for a document and option set, if there is one. */
export function findKnown(
  known: readonly KnownDifference[],
  document: string,
  optionSet: string,
): KnownDifference | undefined {
  return known.find((entry) => entry.document === document && entry.optionSet === optionSet);
}
