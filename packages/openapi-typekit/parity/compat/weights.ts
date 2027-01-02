import path from "node:path";
import { compareIds } from "./ids.ts";
import { isRecord } from "./json.ts";
import { formatJson } from "./prettier.ts";
import type { RunResults } from "./results.ts";

/*
 * What each document costs to run, measured: the seconds one case of it takes on average (both generators and, when
 * the outputs differ, the type check), from a full run's results. Shards are balanced with these, and the
 * pull-request subset is kept to its time budget. Rebuild them with `npm run compat:weights` after the manifest
 * changes.
 */

export const WEIGHTS_FILE = path.join(import.meta.dirname, "weights.json");

export interface Weights {
  /** The day of the run the weights were measured in, as YYYY-MM-DD. */
  readonly measured: string;
  /** Seconds per case, by document id. */
  readonly seconds: ReadonlyMap<string, number>;
}

export function parseWeights(text: string): Weights {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value) || typeof value.measured !== "string" || !isRecord(value.documents)) {
    throw new Error("The compatibility weights have no measured date or documents.");
  }
  const seconds = new Map<string, number>();
  for (const [id, cost] of Object.entries(value.documents)) {
    if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) {
      throw new Error(`The compatibility weights have no cost in seconds for ${id}.`);
    }
    seconds.set(id, cost);
  }
  return { measured: value.measured, seconds };
}

/** The weights as JSON, sorted by id, in the repository's format. */
export async function formatWeights(weights: Weights): Promise<string> {
  const documents = Object.fromEntries([...weights.seconds].sort(([a], [b]) => compareIds(a, b)));
  return formatJson({ measured: weights.measured, documents }, WEIGHTS_FILE);
}

/**
 * Each document's cost in seconds: its measured weight, or for a document no run has measured yet, an estimate from
 * its size at the measured documents' average seconds per byte, and never less than their median, since every run
 * pays for starting both generators.
 */
export function costOf(
  weights: Weights,
  documents: readonly { readonly id: string; readonly size: number }[],
): (id: string) => number {
  const sizes = new Map(documents.map(({ id, size }) => [id, size]));
  const measured = [...weights.seconds].filter(([id]) => sizes.has(id));
  const totalSeconds = measured.reduce((total, [, seconds]) => total + seconds, 0);
  const totalBytes = measured.reduce((total, [id]) => total + (sizes.get(id) ?? 0), 0);
  const perByte = totalBytes === 0 ? 0 : totalSeconds / totalBytes;
  const sorted = measured.map(([, seconds]) => seconds).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 1;
  return (id) => weights.seconds.get(id) ?? Math.max(median, (sizes.get(id) ?? 0) * perByte);
}

/** Each document's average seconds per case, over the cases that ran (skipped ones have no timings). */
export function measureWeights(results: Pick<RunResults, "records">): Map<string, number> {
  const totals = new Map<string, { seconds: number; cases: number }>();
  for (const { document, seconds } of results.records) {
    if (seconds === undefined) continue;
    const total = totals.get(document) ?? { seconds: 0, cases: 0 };
    total.seconds += seconds.reference + seconds.candidate + (seconds.check ?? 0);
    total.cases += 1;
    totals.set(document, total);
  }
  return new Map(
    [...totals].map(([document, { seconds, cases }]) => [document, Math.round((seconds / cases) * 100) / 100]),
  );
}
