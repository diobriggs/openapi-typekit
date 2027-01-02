/*
 * An extra, informational comparison for people migrating with default flags: openapi-typescript with its own
 * defaults, without `--default-non-nullable=false`, against openapi-typekit with its defaults, one case per document.
 * openapi-typescript then makes a property with a `default` required, which openapi-typekit 2 never does, so the
 * outputs can differ in optional markers alone. It never fails the run.
 */

/** The comparison's name, in `--option-set` and the results. */
export const DEFAULT_FLAGS_COMPARISON = "openapi-typescript-defaults";

export const DEFAULT_FLAGS_OUTCOMES = ["same", "optional-markers", "different", "failed", "skipped"] as const;

export type DefaultFlagsOutcome = (typeof DEFAULT_FLAGS_OUTCOMES)[number];

export interface DefaultFlagsRecord {
  readonly document: string;
  /**
   * The same apart from the header; differing only in optional markers; differing in other ways too; either run
   * failed or ran out of time; or the document was skipped.
   */
  readonly outcome: DefaultFlagsOutcome;
  /** For `optional-markers`, how many properties openapi-typekit leaves optional. */
  readonly optionalProperties?: number;
}

/** A property declaration's start: its indentation, `readonly`, and its name, bare, quoted or a number. */
const PROPERTY = /^(\s*(?:readonly )?(?:"(?:[^"\\]|\\.)*"|[A-Za-z_$][\w$]*|\d+(?:\.\d+)?))\?: /;

/**
 * How many properties the candidate marks optional (`name?: T`) where the reference requires them (`name: T`), when
 * that is the only difference between the outputs; `undefined` when they differ in any other way.
 */
export function optionalMarkerChanges(reference: string, candidate: string): number | undefined {
  const referenceLines = reference.split("\n");
  const candidateLines = candidate.split("\n");
  if (referenceLines.length !== candidateLines.length) return undefined;
  let changes = 0;
  for (const [index, line] of candidateLines.entries()) {
    if (line === referenceLines[index]) continue;
    if (line.replace(PROPERTY, "$1: ") !== referenceLines[index]) return undefined;
    changes += 1;
  }
  return changes;
}
