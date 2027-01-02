import path from "node:path";
import type { ParityCase } from "../corpus.ts";
import type { OptionSet } from "./option-sets.ts";

/** One document with one option set, before its document is downloaded; shards are planned from these. */
export interface PlannedCase {
  /** Unique, and safe as a file name, for the outputs written under it. */
  readonly name: string;
  readonly document: string;
  readonly optionSet: OptionSet;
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

/** Every document with every option set. */
export function planCases(documents: readonly string[], optionSets: readonly OptionSet[]): PlannedCase[] {
  return documents.flatMap((document) =>
    optionSets.map((optionSet) => ({
      name: `${document.replace(/[^A-Za-z0-9._-]+/g, "_")}.${optionSet.name.replace(/[^A-Za-z0-9._-]+/g, "_")}`,
      document,
      optionSet,
    })),
  );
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
