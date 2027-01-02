import path from "node:path";
import type { ParityCase } from "../corpus.ts";
import { DEFAULT_FLAGS_COMPARISON } from "./default-flags.ts";
import type { OptionSet } from "./option-sets.ts";

/**
 * Whether a case compares the two CLIs with one option set, or is a document's informational comparison with
 * openapi-typescript's own defaults (default-flags.ts).
 */
export type CaseKind = "compare" | "default-flags";

/** One document with one option set, before its document is downloaded; shards are planned from these. */
export interface PlannedCase {
  /** Unique, and safe as a file name, for the outputs written under it. */
  readonly name: string;
  readonly document: string;
  readonly optionSet: OptionSet;
  readonly kind: CaseKind;
}

/** A downloaded document that both generators can run on. */
export interface RunnableDocument {
  readonly id: string;
  /** Absolute path of the verified download. */
  readonly file: string;
}

/** A planned case ready to run. */
export interface CompatCase extends ParityCase {
  readonly document: string;
  readonly optionSet: string;
}

/** Every document with every option set, and with `defaultFlags`, each document's comparison with default flags. */
export function planCases(
  documents: readonly string[],
  optionSets: readonly OptionSet[],
  defaultFlags: boolean,
): PlannedCase[] {
  const kinds: readonly (readonly [OptionSet, CaseKind])[] = [
    ...optionSets.map((optionSet) => [optionSet, "compare"] as const),
    ...(defaultFlags ? [[{ name: DEFAULT_FLAGS_COMPARISON, flags: [] }, "default-flags"] as const] : []),
  ];
  return documents.flatMap((document) =>
    kinds.map(([optionSet, kind]) => ({
      name: `${safeName(document)}.${safeName(optionSet.name)}`,
      document,
      optionSet,
      kind,
    })),
  );
}

function safeName(text: string): string {
  return text.replace(/[^A-Za-z0-9._-]+/g, "_");
}

/** The parity case for a planned case: the document by absolute path, run from its folder, with the flags after it. */
export function compatCase(planned: PlannedCase, document: RunnableDocument): CompatCase {
  return {
    name: planned.name,
    document: planned.document,
    optionSet: planned.optionSet.name,
    args: [document.file, ...planned.optionSet.flags],
    cwd: path.dirname(document.file),
  };
}
