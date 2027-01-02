import { DIAGNOSES, type Diagnosis, type Outcome, OUTCOMES } from "./classify.ts";
import { DEFAULT_FLAGS_COMPARISON, DEFAULT_FLAGS_OUTCOMES, type DefaultFlagsRecord } from "./default-flags.ts";
import { compareIds } from "./ids.ts";
import { isRecord, isStringArray } from "./json.ts";
import { type FirstDifference, parseFirstDifference } from "./fingerprint.ts";
import type { Source } from "./manifest.ts";
import type { OptionSet } from "./option-sets.ts";
import type { CaseRecord } from "./run-case.ts";

/*
 * A run's results, as JSON: what ran, against what, how long it took, and every case. A sharded run writes one per
 * shard, and the merge reads them back, checks they belong together and cover each case once, and reports on the
 * whole.
 */

/** One shard's timing; an unsharded run is its own single shard. */
export interface ShardRun {
  readonly index: number;
  readonly count: number;
  /** Checking and downloading documents, and the whole shard, in seconds. */
  readonly seconds: { readonly preparation: number; readonly total: number };
}

export interface RunResults {
  /** The day the manifest was built. */
  readonly built: string;
  /** The documents the run covers, skipped ones included, by source. */
  readonly documents: Readonly<Record<Source, number>>;
  readonly optionSets: readonly OptionSet[];
  /** Name and version, such as `openapi-typescript 7.13.0`, and the flags only the reference gets. */
  readonly reference: string;
  readonly referenceFlags: readonly string[];
  /** The candidate CLI's path, relative to the package when it is inside it, and the version it prints. */
  readonly candidate: { readonly file: string; readonly version: string };
  readonly commit: string;
  /** The day of the run, as YYYY-MM-DD in UTC. */
  readonly date: string;
  /** Cases each shard runs at once. */
  readonly jobs: number;
  readonly shards: readonly ShardRun[];
  readonly records: readonly CaseRecord[];
  /** Each document's informational comparison with openapi-typescript's defaults, when the run made it. */
  readonly defaultFlags: readonly DefaultFlagsRecord[];
}

/** How many cases of each option set ended each way, every outcome included. */
export function countOutcomes(
  records: readonly CaseRecord[],
  optionSets: readonly OptionSet[],
): Map<string, Map<Outcome, number>> {
  const counts = new Map(optionSets.map(({ name }) => [name, new Map(OUTCOMES.map((outcome) => [outcome, 0]))]));
  for (const { optionSet, outcome } of records) {
    const set = counts.get(optionSet);
    if (set === undefined) throw new Error(`A case has an unknown option set: ${optionSet}`);
    set.set(outcome, (set.get(outcome) ?? 0) + 1);
  }
  return counts;
}

/** Whether any case fails the run. */
export function failed(results: Pick<RunResults, "records">): boolean {
  return results.records.some((record) => record.failsTheRun);
}

/** Cases sorted by document, then in option set order, so results and reports read the same on every run. */
export function sortedRecords(results: Pick<RunResults, "records" | "optionSets">): CaseRecord[] {
  const order = new Map(results.optionSets.map(({ name }, index) => [name, index]));
  return [...results.records].sort(
    (a, b) => compareIds(a.document, b.document) || (order.get(a.optionSet) ?? 0) - (order.get(b.optionSet) ?? 0),
  );
}

/** The results as JSON, with whether the run failed and the counts per option set ahead of the cases. */
export function formatResults(results: RunResults): string {
  const counts = [...countOutcomes(results.records, results.optionSets)].map(
    ([optionSet, perOutcome]): [string, Record<string, number>] => [optionSet, Object.fromEntries(perOutcome)],
  );
  const json = {
    built: results.built,
    documents: results.documents,
    optionSets: results.optionSets,
    reference: results.reference,
    referenceFlags: results.referenceFlags,
    candidate: results.candidate,
    commit: results.commit,
    date: results.date,
    jobs: results.jobs,
    shards: results.shards,
    failed: failed(results),
    counts: Object.fromEntries(counts),
    records: sortedRecords(results),
    defaultFlags: [...results.defaultFlags].sort((a, b) => compareIds(a.document, b.document)),
  };
  return `${JSON.stringify(json, null, 2)}\n`;
}

/** Reads results a run wrote, checking their shape, since a merge reads them back from a workflow's artifacts. */
export function parseResults(text: string): RunResults {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value)) throw new ResultsError("are not a JSON object");
  const {
    built,
    documents,
    optionSets,
    reference,
    referenceFlags,
    candidate,
    commit,
    date,
    jobs,
    shards,
    records,
    defaultFlags,
  } = value;
  if (typeof built !== "string" || typeof commit !== "string" || typeof date !== "string") {
    throw new ResultsError("have no manifest date, commit or run date");
  }
  if (typeof reference !== "string" || !isStringArray(referenceFlags)) throw new ResultsError("have no reference");
  if (!isRecord(candidate) || typeof candidate.file !== "string" || typeof candidate.version !== "string") {
    throw new ResultsError("have no candidate");
  }
  if (typeof jobs !== "number") throw new ResultsError("have no jobs");
  if (!Array.isArray(optionSets) || !Array.isArray(shards) || !Array.isArray(records) || !Array.isArray(defaultFlags)) {
    throw new ResultsError("have no option sets, shards, records or default-flags comparisons");
  }
  return {
    built,
    documents: parseDocumentCounts(documents),
    optionSets: optionSets.map(parseOptionSet),
    reference,
    referenceFlags,
    candidate: { file: candidate.file, version: candidate.version },
    commit,
    date,
    jobs,
    shards: shards.map(parseShardRun),
    records: records.map(parseRecord),
    defaultFlags: defaultFlags.map(parseDefaultFlagsRecord),
  };
}

/**
 * The results of a sharded run's shards as one run. They must come from the same run, the same manifest, option sets,
 * reference, candidate and commit, with every shard present once and no case twice, so a missing or stray shard stops
 * the merge instead of skewing the report.
 */
export function mergeResults(parts: readonly RunResults[]): RunResults {
  const [first] = parts;
  if (first === undefined) throw new ResultsError("are missing: no shard results to merge");
  const signature = (results: RunResults): string =>
    JSON.stringify([
      results.built,
      results.documents,
      results.optionSets,
      results.reference,
      results.referenceFlags,
      results.candidate,
      results.commit,
    ]);
  if (parts.some((part) => signature(part) !== signature(first))) {
    throw new ResultsError("come from different runs (manifest, option sets, reference, candidate or commit differ)");
  }
  const shards = parts.flatMap((part) => part.shards).sort((a, b) => a.index - b.index);
  const count = shards[0]?.count ?? 0;
  const complete =
    shards.length === count && shards.every((shard, index) => shard.count === count && shard.index === index + 1);
  if (!complete) {
    throw new ResultsError(
      `don't cover every shard once: got ${shards.map(({ index, count: of }) => `${String(index)}/${String(of)}`).join(", ")}`,
    );
  }
  const records = parts.flatMap((part) => part.records);
  const defaultFlags = parts.flatMap((part) => part.defaultFlags);
  const seen = new Set<string>();
  for (const { document, optionSet } of [
    ...records,
    ...defaultFlags.map(({ document }) => ({ document, optionSet: DEFAULT_FLAGS_COMPARISON })),
  ]) {
    const key = JSON.stringify([document, optionSet]);
    if (seen.has(key)) throw new ResultsError(`have ${document} with ${optionSet} twice`);
    seen.add(key);
  }
  return { ...first, shards, records, defaultFlags };
}

/** Results that don't have the expected shape or don't belong together. */
export class ResultsError extends Error {
  override readonly name = "ResultsError";

  constructor(problem: string) {
    super(`The compatibility results ${problem}.`);
  }
}

function parseDocumentCounts(value: unknown): Record<Source, number> {
  if (!isRecord(value)) throw new ResultsError("have no document counts");
  const { "apis-guru": apisGuru, curated } = value;
  if (typeof apisGuru !== "number" || typeof curated !== "number") throw new ResultsError("have no document counts");
  return { "apis-guru": apisGuru, curated };
}

function parseOptionSet(value: unknown): OptionSet {
  if (!isRecord(value) || typeof value.name !== "string" || !isStringArray(value.flags)) {
    throw new ResultsError("have an option set without a name or flags");
  }
  return { name: value.name, flags: value.flags };
}

function parseShardRun(value: unknown): ShardRun {
  if (
    !isRecord(value) ||
    typeof value.index !== "number" ||
    typeof value.count !== "number" ||
    !isRecord(value.seconds) ||
    typeof value.seconds.preparation !== "number" ||
    typeof value.seconds.total !== "number"
  ) {
    throw new ResultsError("have a shard without its number or timing");
  }
  return {
    index: value.index,
    count: value.count,
    seconds: { preparation: value.seconds.preparation, total: value.seconds.total },
  };
}

function parseRecord(value: unknown): CaseRecord {
  if (!isRecord(value)) throw new ResultsError("have a case that isn't an object");
  const {
    document,
    optionSet,
    outcome,
    failsTheRun,
    seconds,
    typeErrors,
    differingExports,
    diff,
    firstDifference,
    causes,
    diagnosis,
    detail,
  } = value;
  const known = OUTCOMES.find((name) => name === outcome);
  if (typeof document !== "string" || typeof optionSet !== "string" || known === undefined) {
    throw new ResultsError("have a case without a document, option set or outcome");
  }
  if (typeof failsTheRun !== "boolean") throw new ResultsError(`have ${document} without whether it fails the run`);
  return {
    document,
    optionSet,
    outcome: known,
    failsTheRun,
    ...(seconds === undefined ? {} : { seconds: parseSeconds(seconds, document) }),
    ...(typeErrors === undefined ? {} : { typeErrors: parseErrorCounts(typeErrors, document) }),
    ...(differingExports === undefined ? {} : { differingExports: parseStrings(differingExports, document) }),
    ...(diff === undefined ? {} : { diff: parseString(diff, document) }),
    ...(firstDifference === undefined
      ? {}
      : { firstDifference: parseRecordFirstDifference(firstDifference, document) }),
    ...(causes === undefined ? {} : { causes: parseStrings(causes, document) }),
    ...(diagnosis === undefined ? {} : { diagnosis: parseDiagnosis(diagnosis, document) }),
    ...(detail === undefined ? {} : { detail: parseString(detail, document) }),
  };
}

function parseRecordFirstDifference(value: unknown, document: string): FirstDifference {
  const parsed = parseFirstDifference(value);
  if (parsed === undefined) throw new ResultsError(`have ${document} with a malformed first differing line`);
  return parsed;
}

function parseDiagnosis(value: unknown, document: string): Diagnosis {
  const known = DIAGNOSES.find((name) => name === value);
  if (known === undefined) throw new ResultsError(`have ${document} with an unknown diagnosis`);
  return known;
}

function parseDefaultFlagsRecord(value: unknown): DefaultFlagsRecord {
  if (!isRecord(value) || typeof value.document !== "string") {
    throw new ResultsError("have a default-flags comparison without a document");
  }
  const { document, outcome, optionalProperties } = value;
  const known = DEFAULT_FLAGS_OUTCOMES.find((name) => name === outcome);
  if (known === undefined) throw new ResultsError(`have ${document}'s default-flags comparison without an outcome`);
  if (optionalProperties !== undefined && typeof optionalProperties !== "number") {
    throw new ResultsError(`have ${document}'s default-flags comparison with a malformed count`);
  }
  return { document, outcome: known, ...(optionalProperties === undefined ? {} : { optionalProperties }) };
}

function parseSeconds(value: unknown, document: string): NonNullable<CaseRecord["seconds"]> {
  if (!isRecord(value) || typeof value.reference !== "number" || typeof value.candidate !== "number") {
    throw new ResultsError(`have ${document} with malformed timings`);
  }
  const { check } = value;
  if (check !== undefined && typeof check !== "number")
    throw new ResultsError(`have ${document} with malformed timings`);
  return { reference: value.reference, candidate: value.candidate, ...(check === undefined ? {} : { check }) };
}

function parseErrorCounts(value: unknown, document: string): NonNullable<CaseRecord["typeErrors"]> {
  if (!isRecord(value) || typeof value.reference !== "number" || typeof value.candidate !== "number") {
    throw new ResultsError(`have ${document} with malformed type error counts`);
  }
  return { reference: value.reference, candidate: value.candidate };
}

function parseStrings(value: unknown, document: string): string[] {
  if (!isStringArray(value)) throw new ResultsError(`have ${document} with malformed exports`);
  return value;
}

function parseString(value: unknown, document: string): string {
  if (typeof value !== "string") throw new ResultsError(`have ${document} with a malformed detail`);
  return value;
}
